// The checks main's ruleset requires, judged on a pull request the way the ruleset judges them: from
// the pull request's own status rollup, which holds the check runs GitHub links to the pull request
// and the commit statuses of its head. A dispatched run's check runs are on the head commit but
// linked to no pull request, so the ruleset ignores them; a dispatched release PR run mirrors its
// required jobs as commit statuses instead (#65, ADR 0034). The merge gate is ./pr-checks.ts.

export type RequiredCheck = { context: string; integration_id: number };

// The shapes of GraphQL's `statusCheckRollup.contexts` nodes, as ./pr-checks.ts queries them.
export type RollupCheckRun = {
  __typename: 'CheckRun';
  name: string;
  databaseId: number;
  status: string;
  conclusion: string | null;
  checkSuite: { app: { databaseId: number } | null } | null;
};

export type RollupStatus = {
  __typename: 'StatusContext';
  context: string;
  state: string;
  createdAt: string;
  creator: { __typename: string; login: string } | null;
};

export type RollupContext = RollupCheckRun | RollupStatus;

// One of the head's workflow runs, as the REST `actions/runs?head_sha=` listing gives it.
export type WorkflowRun = {
  name: string;
  html_url: string;
  status: string;
  conclusion: string | null;
};

export type Checks = {
  // The pull request's head read before and after the other reads, and the commit the rollup is of.
  heads: { before: string; after: string; rollup: string };
  // The pull request's head branch, and whether it comes from another repository.
  branch: string;
  crossRepository: boolean;
  contexts: RollupContext[];
  // The rollup has more contexts than the one page read.
  truncated: boolean;
  workflowRuns: WorkflowRun[];
  // The previous poll's verdict, null on the first.
  previous: Verdict | null;
  mergeable?: string;
};

export type Verdict =
  | { state: 'passed' }
  // `awaiting` names the runs awaiting approval, and how many polls in a row saw only them.
  | { state: 'pending'; checks: string[]; awaiting?: { runs: WorkflowRun[]; polls: number } }
  | { state: 'failed'; checks: string[] }
  | { state: 'awaiting approval'; runs: WorkflowRun[]; checks: string[] }
  | { state: 'conflicting' }
  | { state: 'truncated' };

type Ruleset = { rules: { type: string; parameters?: { required_status_checks?: unknown } }[] };

export const requiredChecks = (ruleset: Ruleset): RequiredCheck[] =>
  ruleset.rules.flatMap((rule) =>
    rule.type === 'required_status_checks'
      ? ((rule.parameters?.required_status_checks ?? []) as RequiredCheck[])
      : [],
  );

// release-please's branch for this repository's one package, the only head whose mirrored
// statuses count without a check run (.github/workflows/release-statuses.yml posts them).
export const releaseBranch = 'release-please--branches--main--components--ripple';

// The GitHub Actions app, whose statuses GraphQL says a Bot named github-actions created (measured
// on #67; REST says github-actions[bot]). Any other integration counts check runs only.
const actionsApp = 15368;
const fromActionsBot = (status: RollupStatus): boolean =>
  status.creator?.__typename === 'Bot' && status.creator.login === 'github-actions';

// The conclusions a required check passes with.
const passing = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

type Judgement = 'missing' | 'pending' | 'failed' | 'passed';

const judgeRun = (run: RollupCheckRun): Judgement =>
  run.status !== 'COMPLETED' ? 'pending' : passing.has(run.conclusion ?? '') ? 'passed' : 'failed';

const judgeStatus = (status: RollupStatus): Judgement =>
  status.state === 'SUCCESS'
    ? 'passed'
    : status.state === 'FAILURE' || status.state === 'ERROR'
      ? 'failed'
      : 'pending';

// Each source of a context, a check run from the integration and a status from its bot, counts by
// its latest entry (a re-run adds a newer one); the context passes only when every source present
// passed, so a status never hides a failed check run of the same name. Statuses belong to a commit,
// not a pull request: one alone counts only on release-please's own PR, never on a fork's PR or
// another branch opened at the same commit.
const judge = (
  check: RequiredCheck,
  contexts: RollupContext[],
  releasePullRequest: boolean,
): Judgement => {
  const run = contexts
    .filter(
      (c): c is RollupCheckRun =>
        c.__typename === 'CheckRun' &&
        c.name === check.context &&
        c.checkSuite?.app?.databaseId === check.integration_id,
    )
    .sort((a, b) => b.databaseId - a.databaseId)[0];
  const status = contexts
    .filter(
      (c): c is RollupStatus =>
        c.__typename === 'StatusContext' &&
        c.context === check.context &&
        check.integration_id === actionsApp &&
        fromActionsBot(c) &&
        (run !== undefined || releasePullRequest),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const judgements = [run && judgeRun(run), status && judgeStatus(status)].filter(
    (j): j is Judgement => j !== undefined,
  );
  return judgements.length === 0
    ? 'missing'
    : ((['failed', 'pending'] as const).find((j) => judgements.includes(j)) ?? 'passed');
};

// Two minutes of ./pr-checks.ts's 10-second polls.
const approvalPolls = 12;

const awaitsApproval = (run: WorkflowRun): boolean =>
  run.conclusion === 'action_required' || run.status === 'action_required';

const running = (run: WorkflowRun): boolean => run.status !== 'completed' && !awaitsApproval(run);

// `mergeable` is the pull request's, as `gh pr view --json mergeable` gives it: a conflict needs a
// rebase, which reruns every check, so waiting for the current ones is wasted. Heads that differ
// say a push replaced the head the checks belong to: they are superseded (a newer push cancels
// them, #430), and even a pass on them is not the new head's (#438), so nothing is judged until the
// next poll. A missing check with a run awaiting approval and none queued or running will never
// come by waiting, but a run about to be dispatched may not be listed yet: release-please's push
// reaches the release-pr job's dispatch in up to about two minutes, so it holds only after
// `approvalPolls` polls in a row saw it.
export const requiredChecksVerdict = (
  required: RequiredCheck[],
  {
    heads,
    branch,
    crossRepository,
    contexts,
    truncated,
    workflowRuns,
    previous,
    mergeable,
  }: Checks,
): Verdict => {
  if (heads.after !== heads.before || heads.rollup !== heads.before) {
    return { state: 'pending', checks: required.map(({ context }) => context) };
  }
  if (mergeable === 'CONFLICTING') {
    return { state: 'conflicting' };
  }
  if (truncated) {
    return { state: 'truncated' };
  }
  const judged = required.map((check) => ({
    name: check.context,
    judgement: judge(check, contexts, branch === releaseBranch && !crossRepository),
  }));
  const named = (...states: Judgement[]) =>
    judged.filter(({ judgement }) => states.includes(judgement)).map(({ name }) => name);
  const failed = named('failed');
  if (failed.length > 0) {
    return { state: 'failed', checks: failed };
  }
  const waiting = named('missing', 'pending');
  if (waiting.length === 0) {
    return { state: 'passed' };
  }
  const approvals = workflowRuns.filter(awaitsApproval);
  if (named('missing').length > 0 && approvals.length > 0 && !workflowRuns.some(running)) {
    const polls = previous?.state === 'pending' ? (previous.awaiting?.polls ?? 0) : 0;
    return polls >= approvalPolls
      ? { state: 'awaiting approval', runs: approvals, checks: named('missing') }
      : { state: 'pending', checks: waiting, awaiting: { runs: approvals, polls: polls + 1 } };
  }
  return { state: 'pending', checks: waiting };
};

export const verdictLine = (pr: number | string, head: string, verdict: Verdict): string => {
  const prefix = `pull request #${pr}:`;
  switch (verdict.state) {
    case 'passed':
      return `${prefix} every required check passed on ${head}`;
    case 'conflicting':
      return `${prefix} conflicts with main: rebase it on origin/main, then run the gate again`;
    case 'truncated':
      return `${prefix} ${head} has more checks than one page holds, so the gate cannot judge them`;
    case 'awaiting approval':
      return `${prefix} awaiting approval: ${verdict.runs.map((run) => `${run.name} ${run.html_url}`).join(', ')}; missing: ${verdict.checks.join(', ')}`;
    default:
      return `${prefix} ${verdict.state}: ${verdict.checks.join(', ')}`;
  }
};

// The GraphQL answer ./pr-checks.ts reads, every level optional: a missing one is refused by name.
type RollupResponse = {
  data?: {
    repository?: {
      pullRequest?: {
        headRefName: string;
        isCrossRepository: boolean;
        commits?: {
          nodes?: {
            commit: {
              oid: string;
              statusCheckRollup: {
                contexts: { pageInfo: { hasNextPage: boolean }; nodes: RollupContext[] };
              } | null;
            };
          }[];
        };
      } | null;
    } | null;
  };
};

export type Rollup = Pick<Checks, 'branch' | 'crossRepository' | 'contexts' | 'truncated'> & {
  oid: string;
};

// The pull request's head branch, its last commit and that commit's rollup.
export const rollupOf = (response: RollupResponse): Rollup => {
  const pullRequest = response.data?.repository?.pullRequest;
  if (!pullRequest) {
    throw new Error('the answer holds no pull request');
  }
  const commit = pullRequest.commits?.nodes?.[0]?.commit;
  if (commit === undefined) {
    throw new Error('the pull request has no commit');
  }
  const contexts = commit.statusCheckRollup?.contexts;
  return {
    oid: commit.oid,
    branch: pullRequest.headRefName,
    crossRepository: pullRequest.isCrossRepository,
    contexts: contexts?.nodes ?? [],
    truncated: contexts?.pageInfo.hasNextPage ?? false,
  };
};

// Runs `attempt`, and after each failure waits the next of `delays` before trying again: a transient
// `gh` or network error ("can't assign requested address", a GraphQL hiccup) must not end the gate
// (#480). When every attempt fails it throws, so a crash is never a pass.
export const retrying = async <T>(
  attempt: () => Promise<T>,
  delays: number[],
  sleep: (ms: number) => Promise<unknown>,
): Promise<T> => {
  for (const delay of delays) {
    try {
      return await attempt();
    } catch {
      await sleep(delay);
    }
  }
  try {
    return await attempt();
  } catch (error) {
    throw new Error(`failed after ${delays.length + 1} attempts: ${(error as Error).message}`);
  }
};
