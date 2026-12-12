// A `Since <version>` mark a change adds to the site names a released version or the one
// release-please will cut next (issue #332).
type Version = [number, number, number];

export type Release = {
  // The repository's tags, as `v<version>`.
  tags: readonly string[];
  // The subjects of main's commits since the latest tag.
  subjects: readonly string[];
  // The pull request's title, which becomes its squashed commit's subject.
  title: string;
  // The title of the open release pull request, if one is open.
  openRelease?: string;
};

type Mark = { path: string; line: number; version: string };

const parse = (text: string): Version => {
  const [major = 0, minor = 0, patch = 0] = text.replace(/^v/, '').split('.').map(Number);
  return [major, minor, patch];
};

const format = (version: Version): string => version.join('.');

const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const latest = (versions: Version[]): Version => versions.sort(compare).at(-1) ?? [0, 0, 0];

// With bump-minor-pre-major, a breaking change below 1.0 bumps the minor, as a feat does.
// shortcut: reads subjects only, so a BREAKING CHANGE footer is missed; read bodies if one is used.
const bumpedVersion = ({ tags, subjects, title }: Release): Version => {
  const [major, minor, patch] = latest(tags.map(parse));
  const all = [...subjects, title];
  const breaking = all.some((subject) => /^\w+(\(.*\))?!:/.test(subject));
  if (breaking && major > 0) {
    return [major + 1, 0, 0];
  }
  const bumpsMinor = breaking || all.some((subject) => /^feat\b/.test(subject));
  return bumpsMinor ? [major, minor + 1, 0] : [major, minor, patch + 1];
};

// A release pull request names the version it cuts, which may be set by hand (Release-As); a
// feat merged after it opened raises it.
const nextVersion = (release: Release): string => {
  const releaseVersions = [release.title, release.openRelease ?? '']
    .map((title) => /^chore\(main\): release (\d+\.\d+\.\d+)$/.exec(title)?.[1])
    .filter((version) => version !== undefined)
    .map(parse);
  return format(latest([bumpedVersion(release), ...releaseVersions]));
};

const versionsIn = (text: string): string[] =>
  [...text.matchAll(/Since (\d+\.\d+\.\d+)/g)].map(([, version = '']) => version);

// Takes each removed mark off the added ones once, so an edit that keeps a mark adds nothing.
const withoutRemoved = (added: string[], removed: string[]): string[] =>
  added.filter((version) => {
    const old = removed.indexOf(version);
    if (old !== -1) {
      removed.splice(old, 1);
    }
    return old === -1;
  });

// Reads a unified diff, counting the new file's lines from each hunk header. A mark counts only
// when the change writes it: a mark that a removed line of the same hunk also held is old, so an
// edit that keeps it (a link added to the line) adds nothing.
const addedMarks = (diff: string): Mark[] => {
  const marks: Mark[] = [];
  let path = '';
  let line = 0;
  let removed: string[] = [];
  for (const text of diff.split('\n')) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(text);
    if (text.startsWith('+++ ')) {
      path = text.slice(4).replace(/^b\//, '');
    } else if (hunk) {
      line = Number(hunk[1]);
      removed = [];
    } else if (text.startsWith('+')) {
      for (const version of withoutRemoved(versionsIn(text), removed)) {
        marks.push({ path, line, version });
      }
      line++;
    } else if (text.startsWith(' ')) {
      line++;
    } else if (text.startsWith('-') && !text.startsWith('--- ')) {
      removed.push(...versionsIn(text));
    }
  }
  return marks;
};

export const sinceMarkProblems = (diff: string, release: Release): string[] => {
  const expected = nextVersion(release);
  const released = new Set(release.tags.map((tag) => tag.replace(/^v/, '')));
  return addedMarks(diff)
    .filter(({ version }) => version !== expected && !released.has(version))
    .map(
      ({ path, line, version }) =>
        `${path}:${line}: "Since ${version}" names neither a released version nor the next one: write Since ${expected}`,
    );
};
