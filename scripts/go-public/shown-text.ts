// The text GitHub shows (item 3 of the go-public audit): bodies, revisions, titles and messages,
// written as files to scan, and the findings in them with what removes each.
import { namesPrivateRepository } from '../pull-request-body';
import type { Answer } from './github';
import { type Item, judged, unreadLists } from './report';
import { servedAction } from './served-history';

const repositoryName = (owner: string, name: string): string =>
  `${owner}/${name.replace(/\.+$/, '').replace(/\.git$/, '')}`.toLowerCase();

// Every repository other than this one that a text names, each once: the public must be able to
// open it, so the audit looks each up.
export const crossRepositoryReferences = (text: string, repository: string): string[] => {
  // github.com paths whose first segment is a GitHub page, not an owner.
  const notOwners = new Set([
    'about',
    'apps',
    'codespaces',
    'collections',
    'enterprise',
    'explore',
    'features',
    'issues',
    'login',
    'marketplace',
    'new',
    'notifications',
    'orgs',
    'organizations',
    'pricing',
    'pulls',
    'search',
    'security',
    'settings',
    'site',
    'sponsors',
    'topics',
    'user-attachments',
    'users',
  ]);
  const shortReference = /(?<![\w./-])([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)#\d+/g;
  const repositoryLink =
    /(?<![\w.-])(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)/g;
  const short = [...text.matchAll(shortReference)];
  const links = [...text.matchAll(repositoryLink)].filter(
    ([, owner = '']) => !notOwners.has(owner.toLowerCase()),
  );
  const names = [...short, ...links].map(([, owner = '', name = '']) =>
    repositoryName(owner, name),
  );
  return [...new Set(names)].filter((name) => name !== repository.toLowerCase());
};

// Numbers a text cites that this repository no longer holds, because they were moved out. Only a
// number up to the highest one held can have been moved out, which leaves colours like #123456 alone.
export const movedOutReferences = (
  text: string,
  repository: string,
  held: Set<number>,
): number[] => {
  const bareReference = /(?<![\w/&#.-])#([1-9]\d*)(?!\w)/g;
  // Issues are also cited by number alone in parentheses: (108), or (96, 108).
  const parenthesisedNumbers = /\(([1-9]\d*(?:,\s*[1-9]\d*)*)\)/g;
  const escapedRepository = repository.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ownLink = new RegExp(`github\\.com/${escapedRepository}/(?:issues|pull)/(\\d+)`, 'gi');
  const highest = Math.max(0, ...held);
  const listed = [...text.matchAll(parenthesisedNumbers)].flatMap(([, list = '']) =>
    list.split(/,\s*/),
  );
  const cited = [
    ...[...text.matchAll(bareReference), ...text.matchAll(ownLink)].map(
      ([, citedNumber]) => citedNumber,
    ),
    ...listed,
  ].map(Number);
  return [...new Set(cited)]
    .filter((citedNumber) => citedNumber <= highest && !held.has(citedNumber))
    .sort((a, b) => a - b);
};

// The kinds of text GitHub shows, each written to files named `<kind>-<id>`.
export type TextKind =
  | 'issue'
  | 'pull'
  | 'issuecomment'
  | 'review'
  | 'reviewcomment'
  | 'commitcomment'
  | 'release'
  | 'title'
  | 'commit'
  | 'tag';

// A body GitHub shows, with the revisions of its edit history, newest first as GitHub lists them.
export type ShownText = {
  kind: TextKind;
  id: string;
  url: string;
  body: string;
  edits: { text: string | null; deletedAt: string | null }[];
};

// An issue, pull request, comment, review or release as the REST API answers it.
export type GitHubText = {
  id: number;
  number?: number;
  node_id: string;
  html_url: string;
  body: string | null;
};

// Issues and pull requests are known by their number, everything else by its id.
export const shownText = (
  kind: TextKind,
  { id, number, node_id, html_url, body }: GitHubText,
  edits: Map<string, ShownText['edits']>,
): ShownText => ({
  kind,
  id: String(number ?? id),
  url: html_url,
  body: body ?? '',
  edits: edits.get(node_id) ?? [],
});

// How a scanned text is shown, which decides what removes a finding from it.
export type Shown =
  | { as: 'current text' }
  | { as: 'revision'; number: number }
  | { as: 'earlier title' }
  | { as: 'message'; commit: string; refs?: string[] };

export type TextDocument = { file: string; url: string; text: string; shown: Shown };

// A deleted revision is no longer shown, and one equal to the current text adds nothing to scan.
export const textDocuments = ({ kind, id, url, body, edits }: ShownText): TextDocument[] => [
  { file: `${kind}-${id}.md`, url, text: body, shown: { as: 'current text' } },
  ...edits.flatMap(({ text, deletedAt }, index) =>
    text !== null && deletedAt === null && text !== body
      ? [
          {
            file: `${kind}-${id}.rev-${index + 1}.md`,
            url,
            text,
            shown: { as: 'revision' as const, number: index + 1 },
          },
        ]
      : [],
  ),
];

// An issue's, pull request's or release's title, and the earlier titles its timeline shows.
export const titleDocuments = ({
  kind,
  id,
  url,
  title,
  earlier,
}: {
  kind: 'issue' | 'pull' | 'release';
  id: string;
  url: string;
  title: string;
  earlier: string[];
}): TextDocument[] => [
  { file: `title-${kind}-${id}.md`, url, text: title, shown: { as: 'current text' } },
  ...earlier.map((text, index) => ({
    file: `title-${kind}-${id}.earlier-${index + 1}.md`,
    url,
    text,
    shown: { as: 'earlier title' as const },
  })),
];

const records = (output: string): string[][] =>
  output
    .split('\x1e')
    .map((record) => record.replace(/^\n/, ''))
    .filter((record) => record !== '')
    .map((record) => record.split('\0'));

// `git log --all --format=%H%x00%B%x1e`: every commit message the mirror serves.
export const commitMessageDocuments = (log: string): TextDocument[] =>
  records(log).map(([commit = '', message = '']) => ({
    file: `commit-${commit}.md`,
    url: `commit ${commit}`,
    text: message,
    shown: { as: 'message', commit },
  }));

// `git for-each-ref refs/tags --format=%(objecttype)%00%(objectname)%00%(refname)%00%(contents)%1e`:
// only an annotated tag carries a message.
export const tagMessageDocuments = (refs: string): TextDocument[] =>
  records(refs)
    .filter(([type]) => type === 'tag')
    .map(([, tag = '', ref = '', message = '']) => {
      const name = ref.replace(/^refs\/tags\//, '');
      // A tag's name may hold a slash; its object's SHA names one file.
      return {
        file: `tag-${tag}.md`,
        url: `tag ${name}`,
        text: message,
        shown: { as: 'message', commit: tag, refs: [ref] },
      };
    });

// Where a finding in a text is, and what removes it from what GitHub shows. A message is acted on
// by the refs that serve its commit, found once a finding needs them.
export const textAction = ({ url, shown }: TextDocument, refs: string[] = []): string => {
  switch (shown.as) {
    case 'current text':
      return `${url} (current text): edit the text`;
    case 'revision':
      return `${url} (revision ${shown.number} of its edit history): delete this revision from the edit history in the web UI`;
    case 'earlier title':
      return `${url} (an earlier title the timeline shows): ask GitHub Support to remove it`;
    case 'message':
      return `${url}: ${servedAction(shown.commit, shown.refs ?? refs)}`;
  }
};

// A finding without a document is one gitleaks reported in a file no shown text was written to;
// `refs` are the refs that serve a message's commit.
export type TextFinding = { problem: string; document?: TextDocument; refs?: string[] };

export const textItem = (findings: TextFinding[], scanned: TextDocument[]): Item => {
  const byShown = Map.groupBy(scanned, ({ shown }) => shown.as);
  const counts = [...byShown].map(([as, documents]) => `${documents.length} ${as}`);
  return judged(
    'The text GitHub shows holds no secret, personal data or private reference',
    findings.map(({ problem, document, refs }) =>
      document ? `${problem}: ${textAction(document, refs)}` : problem,
    ),
    [`${scanned.length} texts scanned: ${counts.join(', ')}`],
  );
};

// A repository the public cannot open: one GitHub does not find, or a private one.
export const hiddenReason = (answer: Answer<{ private?: boolean }>): string | undefined => {
  if (!answer.present) {
    return 'not found';
  }
  return answer.body?.private ? 'private' : undefined;
};

// Every other repository the texts name, once, so each is looked up once.
export const namedRepositories = (documents: TextDocument[], repository: string): string[] => [
  ...new Set(documents.flatMap(({ text }) => crossRepositoryReferences(text, repository))),
];

// GET /issues lists pull requests too: every number this repository holds.
export const heldNumbers = (issues: { number: number }[]): Set<number> =>
  new Set(issues.map(({ number }) => number));

export type TextScan = {
  documents: TextDocument[];
  leaks: { file: string; rule: string }[];
  hidden: Map<string, string>;
  held: Set<number>;
  repository: string;
  // The private repository's hash, for a test; the audit uses the real one.
  privateHash?: string;
};

// The four checks of the text GitHub shows, each finding tied to the text that shows it.
export const textFindings = ({
  documents,
  leaks,
  hidden,
  held,
  repository,
  privateHash,
}: TextScan): TextFinding[] => {
  const byFile = new Map(documents.map((document) => [document.file, document]));
  return [
    ...leaks.flatMap(({ file, rule }) => {
      const document = byFile.get(file);
      return document
        ? [{ problem: `secret or personal data (${rule})`, document }]
        : [
            {
              problem: `secret or personal data (${rule}) in ${file}, which no shown text matches`,
            },
          ];
    }),
    ...documents.flatMap((document) =>
      crossRepositoryReferences(document.text, repository).flatMap((name) => {
        const why = hidden.get(name);
        return why
          ? [{ problem: `names ${name}, which the public cannot see (${why})`, document }]
          : [];
      }),
    ),
    ...documents.flatMap((document) =>
      namesPrivateRepository(document.text, privateHash)
        ? [{ problem: 'names a private repository', document }]
        : [],
    ),
    ...documents.flatMap((document) =>
      movedOutReferences(document.text, repository, held).map((number) => ({
        problem: `cites #${number}, which this repository no longer holds`,
        document,
      })),
    ),
  ];
};

type Issue = GitHubText & { number: number; pull_request?: unknown };

// GET /issues lists pull requests too, told apart by their `pull_request` field.
export const pullRequestNumbers = (
  issues: { number: number; pull_request?: unknown }[],
): number[] =>
  issues.filter(({ pull_request }) => pull_request !== undefined).map(({ number }) => number);

export const textSources = ({
  issues,
  issueComments,
  reviews,
  reviewComments,
  commitComments,
}: {
  issues: Issue[];
  issueComments: GitHubText[];
  reviews: GitHubText[];
  reviewComments: GitHubText[];
  commitComments: GitHubText[];
}): [TextKind, GitHubText[]][] => [
  ['issue', issues.filter(({ pull_request }) => pull_request === undefined)],
  ['pull', issues.filter(({ pull_request }) => pull_request !== undefined)],
  ['issuecomment', issueComments],
  ['review', reviews],
  ['reviewcomment', reviewComments],
  ['commitcomment', commitComments],
];

// An issue's or pull request's timeline of renamed-title events.
export type Renames = {
  number: number;
  title: string;
  url: string;
  renames: { nodes: { previousTitle?: string }[] };
};

export const titleDocumentsOf = (kind: 'issue' | 'pull', timelines: Renames[]): TextDocument[] =>
  timelines.flatMap(({ number, title, url, renames }) =>
    titleDocuments({
      kind,
      id: String(number),
      url,
      title,
      earlier: renames.nodes.flatMap(({ previousTitle }) =>
        previousTitle === undefined ? [] : [previousTitle],
      ),
    }),
  );

export const releaseTitleDocuments = (
  releases: { id: number; html_url: string; name: string | null }[],
): TextDocument[] =>
  releases.flatMap(({ id, html_url, name }) =>
    titleDocuments({
      kind: 'release',
      id: String(id),
      url: html_url,
      title: name ?? '',
      earlier: [],
    }),
  );

// The commit whose serving refs a finding still needs: a commit message's, never a tag's, which
// names its own ref.
export const servingRefsNeeded = ({ document }: TextFinding): string | undefined =>
  document?.shown.as === 'message' && document.shown.refs === undefined
    ? document.shown.commit
    : undefined;

// A node of `nodes(ids:)` with its edit history, as GitHub's GraphQL API answers it.
export type EditsNode = {
  id: string;
  url?: string;
  userContentEdits?: {
    pageInfo: { hasNextPage: boolean };
    nodes: { diff: string | null; deletedAt: string | null }[];
  };
};

// A node GitHub did not answer would drop its history unread, so it stops the audit.
export const editHistories = (
  nodes: (EditsNode | null)[],
): { edits: Map<string, ShownText['edits']>; unread: string[] } => {
  const answered = nodes.map((node) => {
    if (node === null) {
      throw new Error('GitHub answered no node for an edit history');
    }
    return node;
  });
  return {
    edits: new Map(
      answered.map(({ id, userContentEdits }) => [
        id,
        (userContentEdits?.nodes ?? []).map(({ diff, deletedAt }) => ({ text: diff, deletedAt })),
      ]),
    ),
    unread: unreadLists(
      answered.map(({ url, userContentEdits }) => ({
        name: `the edit history of ${url}`,
        hasNextPage: userContentEdits?.pageInfo.hasNextPage ?? false,
      })),
    ),
  };
};
