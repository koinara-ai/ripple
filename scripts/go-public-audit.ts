// The go-public audit (issues #72 and #251): checks everything GitHub serves before the repository is made
// public, and what only a public repository can prove after. Read-only: GET calls and GraphQL
// queries only, and every clone and fetch goes to a temporary directory removed at the end.
// Rules in ./go-public/. Exits 0 when nothing fails, 1 when an item fails, 2 on an error.
//   bun run go-public:audit
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  type Archive,
  type Artifact,
  actionsArchives,
  actionsItem,
  archiveFile,
  gone,
  type Listing,
  listed,
  retryable,
  retryDelaySeconds,
  stepSummaryProblems,
  type WorkflowRun,
} from './go-public/actions';
import { type Answer, graphqlCall, pagedRestCall, restAnswer, restCall } from './go-public/github';
import { removeLeftovers } from './go-public/leftovers';
import { mapWithLimit } from './go-public/pool';
import { exitCode, type Item, renderReport, unreadLists } from './go-public/report';
import { type Runner, runnerItem } from './go-public/runners';
import {
  type Activity,
  activityHeads,
  type ForcePushes,
  fetchOutcome,
  forcePushedHeads,
  headsToFetch,
  historyItem,
  identityFindings,
  identityItem,
  type SupersededHead,
  servedCommits,
  servedCounts,
  supersededRef,
} from './go-public/served-history';
import {
  chooserDocumentation,
  liveRulesets,
  type Pages,
  pagesItem,
  pendingItems,
  publicItem,
  type RepositorySettings,
  type Ruleset,
  readmeImages,
  readmeItem,
  recommendedItem,
  rulesetItem,
  type SecurityAndAnalysis,
  settingsItems,
  siteAddress,
  vulnerabilityReportingItem,
} from './go-public/settings';
import {
  commitMessageDocuments,
  type EditsNode,
  editHistories,
  type GitHubText,
  heldNumbers,
  hiddenReason,
  namedRepositories,
  pullRequestNumbers,
  type Renames,
  releaseTitleDocuments,
  servingRefsNeeded,
  shownText,
  type TextDocument,
  tagMessageDocuments,
  textDocuments,
  textFindings,
  textItem,
  textSources,
  titleDocumentsOf,
} from './go-public/shown-text';
import { gitleaksFindingsTrusted, withoutGitVariables } from './go-public/tools';
import { run as runProcess } from './processes';
import { namesPrivateRepository } from './pull-request-body';

const root = join(import.meta.dir, '..');

const environment = withoutGitVariables(process.env);

const run = (command: string[]) => runProcess(command, { cwd: root, environment });

const succeeded = async (command: string[]): Promise<string> => {
  const result = await run(command);
  if (result.exitCode !== 0) {
    throw new Error(`${command.slice(0, 3).join(' ')} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
};

const get = async <T>(path: string): Promise<Answer<T>> =>
  restAnswer<T>(path, await run(restCall(path)));

const getAll = async <T>(path: string): Promise<T[]> =>
  (JSON.parse(await succeeded(pagedRestCall(path))) as T[][]).flat();

const query = async <T>(document: string, variables: Record<string, string | number | undefined>) =>
  (JSON.parse(await succeeded(graphqlCall(document, variables))) as { data: T }).data;

const gitIn = (mirror: string, ...args: string[]): Promise<string> =>
  succeeded(['git', '-C', mirror, ...args]);

const lines = (output: string): string[] => output.split('\n').filter((line) => line !== '');

// --- The timelines: superseded heads and earlier titles -------------------------------------

type Paged<T> = { pageInfo: { hasNextPage: boolean }; nodes: T[] };

type Timeline = Omit<Renames, 'renames'> & {
  renames: Paged<{ previousTitle?: string }>;
  forcePushes?: Paged<ForcePushes['forcePushes']['nodes'][number]>;
};

const timelines = async (
  repository: string,
  connection: 'issues' | 'pullRequests',
  after?: string,
): Promise<Timeline[]> => {
  const documents = {
    pullRequests: `query($owner: String!, $name: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        pullRequests(first: 50, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            number title url
            forcePushes: timelineItems(first: 100, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT, BASE_REF_FORCE_PUSHED_EVENT]) {
              pageInfo { hasNextPage }
              nodes {
                ... on HeadRefForcePushedEvent { beforeCommit { oid } }
                ... on BaseRefForcePushedEvent { beforeCommit { oid } }
              }
            }
            renames: timelineItems(first: 100, itemTypes: [RENAMED_TITLE_EVENT]) {
              pageInfo { hasNextPage }
              nodes { ... on RenamedTitleEvent { previousTitle } }
            }
          }
        }
      }
    }`,
    issues: `query($owner: String!, $name: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        issues(first: 50, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            number title url
            renames: timelineItems(first: 100, itemTypes: [RENAMED_TITLE_EVENT]) {
              pageInfo { hasNextPage }
              nodes { ... on RenamedTitleEvent { previousTitle } }
            }
          }
        }
      }
    }`,
  };
  const [owner, name] = repository.split('/');
  type Page = { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: Timeline[] };
  const answer = await query<{ repository: Partial<Record<typeof connection, Page>> }>(
    documents[connection],
    { owner, name, after },
  );
  const page = answer.repository[connection];
  if (!page) {
    throw new Error(`GitHub answered no ${connection} page for ${repository}`);
  }
  return page.pageInfo.hasNextPage
    ? [...page.nodes, ...(await timelines(repository, connection, page.pageInfo.endCursor))]
    : page.nodes;
};

const unreadIn = (list: 'forcePushes' | 'renames', timeline: Timeline[]): string[] =>
  unreadLists(
    timeline.map((each) => ({
      name: `the ${list === 'renames' ? 'renamed titles' : 'force pushes'} of ${each.url}`,
      hasNextPage: each[list]?.pageInfo.hasNextPage ?? false,
    })),
  );

const fetchSuperseded = async (mirror: string, heads: SupersededHead[]): Promise<void> => {
  for (const head of heads) {
    const fetched = await run([
      'git',
      '-C',
      mirror,
      'fetch',
      '--quiet',
      'origin',
      `${head.sha}:${supersededRef(head)}`,
    ]);
    fetchOutcome(fetched);
  }
};

// --- 1. Served history --------------------------------------------------------------------

type Leak = { RuleID: string; Commit?: string; File: string };

// gitleaks exits 1 when it finds a leak; its JSON report is the verdict once the scan ran.
const gitleaks = async (args: string[], report: string): Promise<Leak[]> => {
  const result = await run([
    'gitleaks',
    ...args,
    '--no-banner',
    '--redact',
    '--report-format',
    'json',
    '--report-path',
    report,
  ]);
  if (!gitleaksFindingsTrusted(result)) {
    throw new Error(`gitleaks failed: ${result.stderr.trim()}`);
  }
  return JSON.parse(await readFile(report, 'utf8')) as Leak[];
};

export const scanHistory = (mirror: string, report: string): Promise<Leak[]> =>
  gitleaks(['git', '--config', join(root, '.gitleaks.toml'), '--log-opts=--all', mirror], report);

const servingRefs = async (mirror: string, commit: string): Promise<string[]> =>
  lines(await gitIn(mirror, 'for-each-ref', '--contains', commit, '--format=%(refname)'));

type Reach = { published: Set<string>; pulls: Set<string> };

const reachOf = async (mirror: string): Promise<Reach> => ({
  published: new Set(lines(await gitIn(mirror, 'rev-list', '--branches', '--tags'))),
  pulls: new Set(lines(await gitIn(mirror, 'rev-list', '--glob=refs/pull'))),
});

const reachedBy = ({ published, pulls }: Reach): Set<string> => new Set([...published, ...pulls]);

const servedHistory = async ({
  mirror,
  auditDirectory,
  reach,
  unread,
}: {
  mirror: string;
  auditDirectory: string;
  reach: Reach;
  unread: string[];
}): Promise<Item> => {
  const leaks = await scanHistory(mirror, join(auditDirectory, 'history.json'));
  const findings = await Promise.all(
    leaks.map(async ({ RuleID, Commit = '', File }) => ({
      rule: RuleID,
      commit: Commit,
      file: File,
      refs: await servingRefs(mirror, Commit),
    })),
  );
  const counts = servedCounts(
    await gitIn(mirror, 'for-each-ref', '--format=%(refname) %(objectname)'),
    reachedBy(reach),
  );
  const commits = Number((await gitIn(mirror, 'rev-list', '--all', '--count')).trim());
  return historyItem({ ...counts, commits, unread, findings });
};

// --- 2. Commit identities -----------------------------------------------------------------

const commitIdentities = async (mirror: string, reach: Reach, operator: string): Promise<Item> => {
  const log = await gitIn(mirror, 'log', '--all', '--no-show-signature', '--format=%H %ae %ce');
  const taggers = await gitIn(mirror, 'for-each-ref', 'refs/tags', '--format=%(taggeremail:trim)');
  return identityItem(identityFindings(servedCommits({ log, taggers, ...reach }), operator));
};

// --- 3. The text GitHub shows -------------------------------------------------------------

// GitHub answers at most 100 nodes a query.
const editNodes = async (nodeIds: string[]): Promise<(EditsNode | null)[]> => {
  const nodes: (EditsNode | null)[] = [];
  for (let start = 0; start < nodeIds.length; start += 100) {
    const ids = nodeIds.slice(start, start + 100);
    const page = await query<{ nodes: (EditsNode | null)[] }>(
      `query {
        nodes(ids: [${ids.map((id) => JSON.stringify(id)).join(', ')}]) {
          id
          ... on UniformResourceLocatable { url }
          ... on Comment {
            userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { diff deletedAt } }
          }
        }
      }`,
      {},
    );
    nodes.push(...page.nodes);
  }
  return nodes;
};

type Release = GitHubText & { name: string | null };

type ShownDocuments = { documents: TextDocument[]; held: Set<number>; unread: string[] };

const shownDocuments = async ({
  repository,
  mirror,
  issueTimeline,
  pullTimeline,
}: {
  repository: string;
  mirror: string;
  issueTimeline: Timeline[];
  pullTimeline: Timeline[];
}): Promise<ShownDocuments> => {
  const issues = await getAll<GitHubText & { number: number; pull_request?: unknown }>(
    `repos/${repository}/issues?state=all&per_page=100`,
  );
  // One PR at a time: dozens of calls at once can hit GitHub's secondary rate limit.
  const reviews: GitHubText[] = [];
  for (const number of pullRequestNumbers(issues)) {
    reviews.push(
      ...(await getAll<GitHubText>(`repos/${repository}/pulls/${number}/reviews?per_page=100`)),
    );
  }
  const sources = textSources({
    issues,
    issueComments: await getAll<GitHubText>(`repos/${repository}/issues/comments?per_page=100`),
    reviews,
    reviewComments: await getAll<GitHubText>(`repos/${repository}/pulls/comments?per_page=100`),
    commitComments: await getAll<GitHubText>(`repos/${repository}/comments?per_page=100`),
  });
  const { edits, unread } = editHistories(
    await editNodes(sources.flatMap(([, texts]) => texts.map(({ node_id }) => node_id))),
  );
  const releases = await getAll<Release>(`repos/${repository}/releases?per_page=100`);
  const documents = [
    ...sources.flatMap(([kind, texts]) =>
      texts.flatMap((text) => textDocuments(shownText(kind, text, edits))),
    ),
    ...releases.flatMap((release) => textDocuments(shownText('release', release, new Map()))),
    ...titleDocumentsOf('issue', issueTimeline),
    ...titleDocumentsOf('pull', pullTimeline),
    ...releaseTitleDocuments(releases),
    ...commitMessageDocuments(
      await gitIn(mirror, 'log', '--all', '--no-show-signature', '--format=%H%x00%B%x1e'),
    ),
    ...tagMessageDocuments(
      await gitIn(
        mirror,
        'for-each-ref',
        'refs/tags',
        '--format=%(objecttype)%00%(objectname)%00%(refname)%00%(contents)%1e',
      ),
    ),
  ];
  return {
    documents,
    held: heldNumbers(issues),
    unread: [...unread, ...unreadIn('renames', [...issueTimeline, ...pullTimeline])],
  };
};

export const scanTexts = async (
  directory: string,
  report: string,
): Promise<{ file: string; rule: string }[]> =>
  (
    await gitleaks(
      ['dir', '--config', join(root, 'scripts', 'go-public.gitleaks.toml'), directory],
      report,
    )
  ).map(({ File, RuleID }) => ({ file: basename(File), rule: RuleID }));

const hiddenRepositories = async (repositories: string[]): Promise<Map<string, string>> => {
  const hidden = new Map<string, string>();
  for (const repository of repositories) {
    const reason = hiddenReason(await get<{ private?: boolean }>(`repos/${repository}`));
    if (reason) {
      hidden.set(repository, reason);
    }
  }
  return hidden;
};

const shownTextItem = async ({
  repository,
  mirror,
  auditDirectory,
  shown: { documents, held, unread },
}: {
  repository: string;
  mirror: string;
  auditDirectory: string;
  shown: ShownDocuments;
}): Promise<Item> => {
  const directory = join(auditDirectory, 'texts');
  await mkdir(directory);
  await Promise.all(documents.map(({ file, text }) => writeFile(join(directory, file), text)));
  const leaks = await scanTexts(directory, join(auditDirectory, 'texts.json'));
  const hidden = await hiddenRepositories(namedRepositories(documents, repository));
  const findings = await Promise.all(
    textFindings({ documents, leaks, hidden, held, repository }).map(async (finding) => {
      const commit = servingRefsNeeded(finding);
      return commit ? { ...finding, refs: await servingRefs(mirror, commit) } : finding;
    }),
  );
  return textItem([...findings, ...unread.map((problem) => ({ problem }))], documents);
};

// --- 4. Workflow run logs and artifacts -----------------------------------------------------

// The pages of a listing that answers an object, such as GET /actions/runs.
const pagesOf = async <K extends string, T>(path: string): Promise<Listing<K, T>[]> =>
  JSON.parse(await succeeded(pagedRestCall(path))) as Listing<K, T>[];

// A download that may pass: a dropped connection, a rate limit or a server error.
class Transient extends Error {
  constructor(
    message: string,
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
}

// An answer no retry changes: it stops the audit.
class Refused extends Error {}

// What a failed fetch says, without its URL: the redirect's address is signed.
const reasonOf = (error: unknown): string =>
  error instanceof Transient
    ? error.message
    : ((error as { code?: string }).code ??
      (error instanceof Error ? error.name : 'unknown error'));

const downloadOnce = async (
  address: string,
  path: string,
  file: string,
  token: string,
): Promise<boolean> => {
  // biome-ignore lint/plugin: api.github.com is no local server, so the proxy variables apply and the one connection per host is reused; verbose stays off for the token.
  const api = await fetch(`${address}/${path}`, {
    redirect: 'manual',
    verbose: false,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  // The zip itself is on GitHub's storage, at a signed address: no token goes there.
  const storage = api.headers.get('location');
  const response = api.status >= 300 && api.status < 400 && storage ? await fetch(storage) : api;
  if (response.ok) {
    await Bun.write(file, response);
    return true;
  }
  await response.body?.cancel();
  if (gone(response.status)) {
    return false;
  }
  const retryAfter = response.headers.get('retry-after');
  if (retryable(response.status, retryAfter !== null)) {
    throw new Transient(`HTTP ${response.status}`, retryAfter === null ? null : Number(retryAfter));
  }
  throw new Refused(`GET ${path} failed: HTTP ${response.status}`);
};

const retries = 4;

// The zip GitHub serves at `path`, written to `file`: false when GitHub no longer serves it. A
// dropped connection or a transient answer is tried again, never counted as gone.
export const download = async (
  path: string,
  file: string,
  token: string,
  address = 'https://api.github.com',
  pause: (seconds: number) => Promise<void> = (seconds) => Bun.sleep(1000 * seconds),
): Promise<boolean> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await downloadOnce(address, path, file, token);
    } catch (error) {
      if (error instanceof Refused) {
        throw error;
      }
      if (attempt > retries) {
        throw new Error(`GET ${path} failed after ${attempt} tries: ${reasonOf(error)}`);
      }
      const asked = error instanceof Transient ? error.retryAfter : null;
      await pause(retryDelaySeconds(attempt, asked));
    }
  }
};

// A run's logs are a zip of text files, and an artifact may hold a tarball (github-pages) in its
// zip: gitleaks opens archives three levels deep.
export const scanArchives = async (
  directory: string,
  report: string,
): Promise<{ file: string; rule: string }[]> =>
  (
    await gitleaks(
      [
        'dir',
        '--config',
        join(root, 'scripts', 'go-public.gitleaks.toml'),
        '--max-archive-depth',
        '3',
        directory,
      ],
      report,
    )
  ).map(({ File, RuleID }) => ({ file: archiveFile(File), rule: RuleID }));

// Logs name many public action repositories, so the private name is matched by hash, never by a
// lookup of every repository a log names. unzip exits 1 on a warning, such as an empty zip.
export const namesPrivateRepositoryIn = async (
  zip: string,
  privateHash?: string,
): Promise<boolean> => {
  const result = await run(['unzip', '-p', zip]);
  if (result.exitCode > 1) {
    throw new Error(`unzip of ${basename(zip)} failed: ${result.stderr.trim()}`);
  }
  return namesPrivateRepository(result.stdout, privateHash);
};

// Whether each commit's .github/ writes a step summary; a commit the mirror lacks is left out.
const summaryWriters = async (mirror: string, commits: string[]): Promise<Map<string, boolean>> => {
  const writes = new Map<string, boolean>();
  for (const commit of new Set(commits)) {
    const { exitCode } = await run([
      'git',
      '-C',
      mirror,
      'grep',
      '--quiet',
      'GITHUB_STEP_SUMMARY',
      commit,
      '--',
      '.github',
    ]);
    if (exitCode <= 1) {
      writes.set(commit, exitCode === 0);
    }
  }
  return writes;
};

// The connections the downloads hold, and the archives on disk at once.
const connections = 6;
const batchSize = 24;

const actionsLogsAndArtifacts = async (
  repository: string,
  mirror: string,
  auditDirectory: string,
): Promise<Item> => {
  const runs = listed(
    'the workflow runs',
    'workflow_runs',
    await pagesOf<'workflow_runs', WorkflowRun>(`repos/${repository}/actions/runs?per_page=100`),
  );
  const artifacts = listed(
    'the artifacts',
    'artifacts',
    await pagesOf<'artifacts', Artifact>(`repos/${repository}/actions/artifacts?per_page=100`),
  );
  const { archives, unread } = actionsArchives(repository, runs.items, artifacts.items);
  const directory = join(auditDirectory, 'actions');
  await mkdir(directory);
  const token = (await succeeded(['gh', 'auth', 'token'])).trim();
  const scanned: Archive[] = [];
  const gone: Archive[] = [];
  const named: string[] = [];
  const leaks: { file: string; rule: string }[] = [];
  // A few at a time over reused connections, and each batch scanned and deleted before the next,
  // so the disk holds a batch, never every archive.
  for (let start = 0; start < archives.length; start += batchSize) {
    const batch = archives.slice(start, start + batchSize);
    const served = await mapWithLimit(batch, connections, ({ path, file }) =>
      download(path, join(directory, file), token),
    );
    const fetched = batch.filter((_, index) => served[index]);
    gone.push(...batch.filter((_, index) => !served[index]));
    scanned.push(...fetched);
    for (const { file } of fetched) {
      if (await namesPrivateRepositoryIn(join(directory, file))) {
        named.push(file);
      }
    }
    leaks.push(...(await scanArchives(directory, join(auditDirectory, `actions-${start}.json`))));
    await Promise.all(fetched.map(({ file }) => rm(join(directory, file))));
  }
  const writes = await summaryWriters(
    mirror,
    runs.items.map(({ head_sha }) => head_sha),
  );
  return actionsItem({
    scanned,
    gone,
    leaks,
    named,
    unread: [
      ...runs.unread,
      ...artifacts.unread,
      ...unread,
      ...stepSummaryProblems(runs.items, writes),
    ],
  });
};

// --- A self-hosted runner or its variable ---------------------------------------------------

const runners = async (repository: string): Promise<Item> =>
  runnerItem(
    await pagesOf<'runners', Runner>(`repos/${repository}/actions/runners?per_page=100`),
    await get(`repos/${repository}/actions/variables/CI_RUNNER`),
  );

// --- After the switch ---------------------------------------------------------------------

const answers = async (url: string): Promise<number> =>
  (await fetch(url, { method: 'GET', redirect: 'follow' })).status;

// What GitHub serves is the default branch: the mirror's HEAD, never the working tree.
const served = (mirror: string, path: string): Promise<string> =>
  gitIn(mirror, 'show', `HEAD:${path}`);

// GET /repos/{owner}/{repo}, as GitHub answers it.
type RepositoryAnswer = RepositorySettings & {
  private: boolean;
  default_branch: string;
  security_and_analysis: SecurityAndAnalysis;
};

const afterSwitchItems = async (
  repository: string,
  mirror: string,
  repositoryAnswer: RepositoryAnswer,
): Promise<Item[]> => {
  const pages = await get<Pages>(`repos/${repository}/pages`);
  const address = siteAddress(pages);
  const siteStatus = address ? await answers(address) : null;
  const chooser = chooserDocumentation(await served(mirror, '.github/ISSUE_TEMPLATE/config.yml'));
  const images = readmeImages(
    await served(mirror, 'README.md'),
    repository,
    repositoryAnswer.default_branch,
  );
  const imageStatuses: (readonly [string, number])[] = [];
  for (const image of images) {
    imageStatuses.push([image, await answers(image)]);
  }
  const declared = JSON.parse(await served(mirror, '.github/rulesets/main.json')) as Ruleset;
  const listed = await getAll<{ id: number }>(`repos/${repository}/rulesets?per_page=100`);
  const rulesetAnswers: Answer<Ruleset>[] = [];
  for (const { id } of listed) {
    rulesetAnswers.push(await get<Ruleset>(`repos/${repository}/rulesets/${id}`));
  }
  return [
    publicItem(),
    vulnerabilityReportingItem(await get(`repos/${repository}/private-vulnerability-reporting`)),
    pagesItem(pages.present ? pages.body : null, siteStatus, chooser),
    readmeItem(imageStatuses),
    rulesetItem(declared, liveRulesets(rulesetAnswers)),
    recommendedItem(
      repositoryAnswer.security_and_analysis,
      await get(`repos/${repository}/vulnerability-alerts`),
    ),
  ];
};

// --- The audit ----------------------------------------------------------------------------

// How long an item took, on stderr beside the report: the downloads of item 4 dominate a run.
const timed = async (name: string, item: Promise<Item>): Promise<Item> => {
  const start = performance.now();
  const done = await item;
  console.error(
    `go-public audit: ${name} took ${Math.round((performance.now() - start) / 60000)} min`,
  );
  return done;
};

const audit = async (auditDirectory: string): Promise<number> => {
  const { nameWithOwner: repository } = JSON.parse(
    await succeeded(['gh', 'repo', 'view', '--json', 'nameWithOwner']),
  ) as { nameWithOwner: string };
  const repositoryAnswer = JSON.parse(
    await succeeded(restCall(`repos/${repository}`)),
  ) as RepositoryAnswer;
  // Read at run time and never stored or printed.
  const operator = (await succeeded(['git', 'config', 'user.email'])).trim();
  const mirror = join(auditDirectory, 'mirror.git');
  await succeeded([
    'git',
    'clone',
    '--quiet',
    '--mirror',
    `https://github.com/${repository}.git`,
    mirror,
  ]);
  const issueTimeline = await timelines(repository, 'issues');
  const pullTimeline = await timelines(repository, 'pullRequests');
  const activity = await getAll<Activity>(`repos/${repository}/activity?per_page=100`);
  const reach = await reachOf(mirror);
  await fetchSuperseded(
    mirror,
    headsToFetch(
      [
        ...forcePushedHeads(
          pullTimeline.map(({ number, forcePushes = { nodes: [] } }) => ({ number, forcePushes })),
        ),
        ...activityHeads(activity),
      ],
      reachedBy(reach),
    ),
  );
  const shown = await shownDocuments({ repository, mirror, issueTimeline, pullTimeline });
  const before = [
    await servedHistory({
      mirror,
      auditDirectory,
      reach,
      unread: unreadIn('forcePushes', pullTimeline),
    }),
    await commitIdentities(mirror, reach, operator),
    await shownTextItem({ repository, mirror, auditDirectory, shown }),
    await timed('item 4', actionsLogsAndArtifacts(repository, mirror, auditDirectory)),
    ...settingsItems(repositoryAnswer),
    await runners(repository),
  ];
  const after = repositoryAnswer.private
    ? pendingItems()
    : await afterSwitchItems(repository, mirror, repositoryAnswer);
  console.log(renderReport(before, after));
  return exitCode([...before, ...after]);
};

if (import.meta.main) {
  // The directory holds a mirror of the private history and every text: a signal skips the
  // finally, so it removes the directory itself, then exits as killed.
  await removeLeftovers(tmpdir());
  const auditDirectory = await mkdtemp(join(tmpdir(), 'ripple-go-public-'));
  const remove = () => rm(auditDirectory, { recursive: true, force: true });
  const signals = [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ] as const;
  let signalled: Promise<void> | undefined;
  for (const [signal, code] of signals) {
    process.on(signal, () => {
      signalled ??= remove().finally(() => process.exit(code));
    });
  }
  try {
    process.exitCode = await audit(auditDirectory);
  } catch (error) {
    console.error(`go-public audit: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  } finally {
    await (signalled ?? remove());
  }
}
