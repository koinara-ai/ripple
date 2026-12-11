// What GitHub serves of the history (items 1 and 2 of the go-public audit): where each commit is
// served, what removes a finding from it, and whose addresses its commits carry.
import { type Item, judged } from './report';

// An address is never printed whole: its first character and its domain's first character only.
export const maskAddress = (address: string): string => {
  const [local = '', domain = ''] = address.split('@');
  return `${local.slice(0, 1)}…@${domain.slice(0, 1)}…`;
};

// A head GitHub still serves by SHA, though no branch points to it any more.
export type SupersededHead = { sha: string; pull?: number };

// The audit fetches each one into its mirror under this ref, so a scan with --all reaches it.
export const supersededRef = ({ sha, pull }: SupersededHead): string =>
  pull === undefined ? `refs/superseded/push/${sha}` : `refs/superseded/pull/${pull}/${sha}`;

// What makes a finding on a commit go away, by the refs that serve it: a branch or a tag is
// rewritten (issue #139), while pull refs and superseded heads only GitHub Support can purge.
export const servedAction = (commit: string, refs: string[]): string => {
  // A commit on many branches would name them all: three are enough to find it.
  const named = (list: string[]): string =>
    list.length > 3
      ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more refs`
      : list.join(', ');
  const published = refs.filter(
    (ref) => ref.startsWith('refs/heads/') || ref.startsWith('refs/tags/'),
  );
  if (published.length > 0) {
    return `rewrite history: ${named(published)} serve it`;
  }
  const pulls = refs.filter((ref) => ref.startsWith('refs/pull/'));
  if (pulls.length > 0) {
    return `ask GitHub Support to purge ${commit}, served by ${named(pulls)}`;
  }
  const superseded = refs
    .map((ref) => /^refs\/superseded\/(?:pull\/(\d+)|push)\/([0-9a-f]+)$/.exec(ref))
    .find(Boolean);
  if (!superseded) {
    return `ask GitHub Support to purge ${commit}, served by ${named(refs)}`;
  }
  const [, pull, head] = superseded;
  const by = pull === undefined ? 'a head a push superseded' : `a superseded head of PR #${pull}`;
  return `ask GitHub Support to purge ${head}, ${by}`;
};

// GitHub refuses a commit it no longer serves; any other failure of a fetch (the network, the
// credentials) must stop the audit, or a head it never scanned would pass.
export const notServed = (fetchError: string): boolean =>
  /not our ref|couldn't find remote ref/.test(fetchError);

// A fetch of a superseded head: fetched, refused by GitHub, or failed, which stops the audit.
export const fetchOutcome = ({
  exitCode,
  stderr,
}: {
  exitCode: number;
  stderr: string;
}): 'fetched' | 'not served' => {
  if (exitCode === 0) {
    return 'fetched';
  }
  if (notServed(stderr)) {
    return 'not served';
  }
  throw new Error(`fetch failed: ${stderr.trim()}`);
};

// The refs GitHub serves by name, and the superseded heads it serves only by SHA: a head that a
// branch, a tag or a pull ref also reaches is already counted there.
//   git for-each-ref --format='%(refname) %(objectname)'
export const servedCounts = (
  forEachRef: string,
  reached: Set<string>,
): { refs: number; superseded: number } => {
  const refs = forEachRef
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split(' '));
  const superseded = refs.filter(([ref = '']) => ref.startsWith('refs/superseded/'));
  return {
    refs: refs.length - superseded.length,
    superseded: superseded.filter(([, commit = '']) => !reached.has(commit)).length,
  };
};

// GET /repos/{owner}/{repo}/activity: every push, force push, merge and branch deletion, with the
// head it replaced and the head it left. A branch deleted since leaves its heads served by SHA.
export type Activity = { before: string | null; after: string | null };

export const activityHeads = (activity: Activity[]): SupersededHead[] => {
  const shas = activity
    .flatMap(({ before, after }) => [before, after])
    .filter((sha): sha is string => sha !== null && !/^0+$/.test(sha));
  return [...new Set(shas)].map((sha) => ({ sha }));
};

// A pull request's force-push events, which GitHub keeps for good.
export type ForcePushes = {
  number: number;
  forcePushes: { nodes: { beforeCommit?: { oid: string } | null }[] };
};

export const forcePushedHeads = (pulls: ForcePushes[]): SupersededHead[] =>
  pulls.flatMap(({ number, forcePushes }) =>
    forcePushes.nodes.flatMap(({ beforeCommit }) =>
      beforeCommit ? [{ sha: beforeCommit.oid, pull: number }] : [],
    ),
  );

// A head the mirror already reaches needs no fetch; one both sources name is fetched once, under
// its pull request when it has one.
export const headsToFetch = (heads: SupersededHead[], reached: Set<string>): SupersededHead[] =>
  [...Map.groupBy(heads, ({ sha }) => sha).values()]
    .map((named) => named.find(({ pull }) => pull !== undefined) ?? named[0])
    .filter((head): head is SupersededHead => head !== undefined && !reached.has(head.sha));

// Where GitHub serves a commit, from the most to the least visible.
export type Place = 'branch or tag' | 'pull ref' | 'superseded head';

export type ServedCommit = { place: Place; addresses: string[] };

export type IdentityFinding = { address: string; commits: Record<Place, number> };

// The operator's address, read at run time, and GitHub's noreply forms are the only ones allowed.
export const identityFindings = (commits: ServedCommit[], operator: string): IdentityFinding[] => {
  const githubNoreply = /^(?:noreply@github\.com|[^@]+@users\.noreply\.github\.com)$/i;
  const others = commits.flatMap(({ place, addresses }) =>
    [...new Set(addresses.map((address) => address.toLowerCase()))]
      .filter((address) => address !== operator.toLowerCase() && !githubNoreply.test(address))
      .map((address) => ({ place, address })),
  );
  const places: Place[] = ['branch or tag', 'pull ref', 'superseded head'];
  return [...Map.groupBy(others, ({ address }) => address)].map(([address, served]) => ({
    address: maskAddress(address),
    commits: Object.fromEntries(
      places.map((place) => [place, served.filter((each) => each.place === place).length]),
    ) as Record<Place, number>,
  }));
};

// A gitleaks finding in the mirror, with the refs that serve its commit.
export type HistoryFinding = { rule: string; commit: string; file: string; refs: string[] };

export type HistoryScan = {
  refs: number;
  superseded: number;
  commits: number;
  // Lists GitHub has more of than the audit read: a pass would hide them.
  unread: string[];
  findings: HistoryFinding[];
};

const tally = (values: string[]): string =>
  [...new Set(values)]
    .map((value) => {
      const count = values.filter((each) => each === value).length;
      return count > 1 ? `${value} x${count}` : value;
    })
    .join(', ');

export const historyItem = ({ refs, superseded, commits, unread, findings }: HistoryScan): Item => {
  const byCommit = Map.groupBy(findings, ({ commit }) => commit);
  const problems = [...byCommit].map(([commit, found]) => {
    const files = [...new Set(found.map(({ file }) => file))].join(', ');
    const action = servedAction(commit, found[0]?.refs ?? []);
    return `${tally(found.map(({ rule }) => rule))} in ${commit} (${files}): ${action}`;
  });
  return judged(
    'Served history holds no secret or personal data',
    [...problems, ...unread],
    [
      `${refs} refs, ${superseded} superseded heads and ${commits} commits scanned; superseded heads come from the activity list and the force pushes of pull requests`,
    ],
  );
};

export const identityItem = (findings: IdentityFinding[]): Item => {
  const resolution: Record<Place, string> = {
    'branch or tag':
      'commits on branches or tags (rewrite history: resolved by #139 before the switch)',
    'pull ref': 'only behind pull refs (ask GitHub Support to purge them)',
    'superseded head': 'only in superseded heads (ask GitHub Support to purge them)',
  };
  return judged(
    "Commit identities are the owner's or GitHub's",
    findings.map(({ address, commits }) => {
      const places = (Object.keys(resolution) as Place[])
        .filter((place) => commits[place] > 0)
        .map((place) => `${commits[place]} ${resolution[place]}`);
      return `${address}: ${places.join('; ')}`;
    }),
  );
};

export const placeOf = (commit: string, published: Set<string>, pulls: Set<string>): Place => {
  if (published.has(commit)) {
    return 'branch or tag';
  }
  return pulls.has(commit) ? 'pull ref' : 'superseded head';
};

// `git log --all --format='%H %ae %ce'`, and the taggers of `for-each-ref refs/tags`, which are
// served with the tags; a lightweight tag has no tagger.
export const servedCommits = ({
  log,
  taggers,
  published,
  pulls,
}: {
  log: string;
  taggers: string;
  published: Set<string>;
  pulls: Set<string>;
}): ServedCommit[] => [
  ...log
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [commit = '', ...addresses] = line.split(' ');
      return { place: placeOf(commit, published, pulls), addresses };
    }),
  ...taggers
    .split('\n')
    .filter((tagger) => tagger !== '')
    .map((tagger) => ({ place: 'branch or tag' as const, addresses: [tagger] })),
];
