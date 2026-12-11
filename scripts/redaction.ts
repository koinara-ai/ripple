// Everything the scripts publish or keep from a real harness run passes through here first: agent and
// operator tokens, the session's own secret, and the operator's folders never leave the machine. The
// home folder is given, never read here: each entry file reads it once.
import { basename, join } from 'node:path';

// Home paths appear as paths and as Claude Code's project slugs, where every other character is '-'.
export const redact = (text: string, home: string) =>
  text
    .replaceAll(home, '~')
    .replaceAll(home.replace(/[^A-Za-z0-9]/g, '-'), '-~')
    .replaceAll(/rp[lo]_[A-Za-z0-9_-]{43}/g, (token) => `${token.slice(0, 4)}{redacted}`);

// Searching for the part after the prefix finds the token whole and a copy that dropped the prefix.
export const secretOf = (token: string): string => token.replace(/^rp[lo]_/, '');

// A secret shown in parts is still shown: any run of twelve or more of its characters counts.
const secretFragments = (secret: string): string[] => {
  const size = Math.min(12, secret.length);
  return Array.from({ length: secret.length - size + 1 }, (_, start) =>
    secret.slice(start, start + size),
  );
};

export const holdsSecret = (text: string, secret: string): boolean =>
  secretFragments(secret).some((fragment) => text.includes(fragment));

const startsOf = (text: string, fragment: string): number[] => {
  const starts: number[] = [];
  for (let at = text.indexOf(fragment); at !== -1; at = text.indexOf(fragment, at + 1)) {
    starts.push(at);
  }
  return starts;
};

// Every character that a fragment of the secret covers is hidden, so overlapping fragments hide the
// whole token, up to its last characters; each hidden stretch shows once as {redacted}.
const redactSecret = (text: string, secret: string): string => {
  if (secret === '') {
    return text;
  }
  const covered = new Set(
    secretFragments(secret).flatMap((fragment) =>
      startsOf(text, fragment).flatMap((start) =>
        Array.from({ length: fragment.length }, (_, offset) => start + offset),
      ),
    ),
  );
  // Split by UTF-16 code units, the units indexOf counts.
  return text
    .split('')
    .map((character, index) => {
      if (!covered.has(index)) {
        return character;
      }
      return covered.has(index - 1) ? '' : '{redacted}';
    })
    .join('');
};

// A folder of the run is shown by its name, as {name}, never by its path nor by the project slug
// Claude Code makes of it. Braces, not angle brackets, which GitHub strips from Markdown as tags.
type Folder = { path: string; name: string };

// Where a run's texts come from: its named folders and the operator's home.
export type RunPlaces = { folders: Folder[]; home: string };

// The secrets of the run: each agent's token without its prefix, hidden whole and in parts.
export type Redaction = RunPlaces & { secrets: string[] };

export const redactRun = (text: string, redaction: Redaction): string => {
  const withoutSecret = redaction.secrets.reduce(redactSecret, text);
  const innermostFirst = redaction.folders.toSorted(
    (one, other) => other.path.length - one.path.length,
  );
  const withoutFolders = innermostFirst.reduce(
    (redacted, folder) =>
      redacted
        .replaceAll(folder.path, `{${folder.name}}`)
        .replaceAll(folder.path.replace(/[^A-Za-z0-9]/g, '-'), `{${folder.name}}`),
    withoutSecret,
  );
  return redact(withoutFolders, redaction.home);
};

type RunFolders = {
  checkout: string;
  harnesses: string;
  home: string;
  temporary: { alias: string; real: string };
  runFolder: string;
};

// The temporary folder has two paths (macOS's /var/folders is a link to /private/var/folders), and a
// session sees the first in TMPDIR while the run made its folder under the second: both are named.
export const runPlacesOf = (run: RunFolders): RunPlaces => {
  const runFolderAlias = join(run.temporary.alias, basename(run.runFolder));
  const folders = [
    { path: run.checkout, name: 'repo' },
    { path: run.harnesses, name: 'harnesses' },
    { path: run.runFolder, name: 'run' },
    { path: runFolderAlias, name: 'run' },
    { path: run.temporary.real, name: 'tmp' },
    { path: run.temporary.alias, name: 'tmp' },
  ];
  const unique = folders.filter(
    (folder, index) => folders.findIndex((other) => other.path === folder.path) === index,
  );
  return { folders: unique, home: run.home };
};

// Redacted before it is rendered: rendering cuts long texts, which could cut a token in two. A
// transcript that cannot be rendered leaves a note, never a lost grade.
export const curatedTranscript = (
  raw: string,
  render: (raw: string) => string,
  redaction: Redaction,
): string => {
  try {
    return render(redactRun(raw, redaction));
  } catch (error) {
    return `(The transcript could not be rendered: ${redactRun(String(error), redaction)})`;
  }
};
