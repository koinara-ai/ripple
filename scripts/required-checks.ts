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
  creator: { login: string } | null;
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
  contexts: RollupContext[];
  // The rollup has more contexts than the one page read.
  truncated?: boolean;
  workflowRuns?: WorkflowRun[];
  mergeable?: string;
  headMoved?: boolean;
};

export type Verdict =
  | { state: 'passed' }
  | { state: 'pending'; checks: string[] }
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

// The bot whose commit statuses come from an integration, as GraphQL names a status's creator
// (measured on #67: REST says github-actions[bot]). Any other integration counts check runs only.
const statusCreators = new Map([[15368, 'github-actions']]);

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
// passed, so a status never hides a failed check run of the same name.
const judge = (check: RequiredCheck, contexts: RollupContext[]): Judgement => {
  const run = contexts
    .filter(
      (c): c is RollupCheckRun =>
        c.__typename === 'CheckRun' &&
        c.name === check.context &&
        c.checkSuite?.app?.databaseId === check.integration_id,
    )
    .sort((a, b) => b.databaseId - a.databaseId)[0];
  const creator = statusCreators.get(check.integration_id);
  const status = contexts
    .filter(
      (c): c is RollupStatus =>
        c.__typename === 'StatusContext' &&
        c.context === check.context &&
        creator !== undefined &&
        c.creator?.login === creator,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const judgements = [run && judgeRun(run), status && judgeStatus(status)].filter(
    (j): j is Judgement => j !== undefined,
  );
  return judgements.length === 0
    ? 'missing'
    : ((['failed', 'pending'] as const).find((j) => judgements.includes(j)) ?? 'passed');
};

const awaitsApproval = (run: WorkflowRun): boolean =>
  run.conclusion === 'action_required' || run.status === 'action_required';

const running = (run: WorkflowRun): boolean => run.status !== 'completed' && !awaitsApproval(run);

// `mergeable` is the pull request's, as `gh pr view --json mergeable` gives it: a conflict needs a
// rebase, which reruns every check, so waiting for the current ones is wasted. `headMoved` says a push
// replaced the head the checks belong to: they are superseded (a newer push cancels them, #430), and
// even a pass on them is not the new head's (#438), so nothing is judged until the next poll. A
// missing check with a run awaiting approval and none queued or running will never come by waiting.
export const requiredChecksVerdict = (
  required: RequiredCheck[],
  { contexts, truncated = false, workflowRuns = [], mergeable, headMoved = false }: Checks,
): Verdict => {
  if (headMoved) {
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
    judgement: judge(check, contexts),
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
    return { state: 'awaiting approval', runs: approvals, checks: named('missing') };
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

type RollupResponse = {
  data: {
    repository: {
      pullRequest: {
        commits: {
          nodes: {
            commit: {
              oid: string;
              statusCheckRollup: {
                contexts: { pageInfo: { hasNextPage: boolean }; nodes: RollupContext[] };
              } | null;
            };
          }[];
        };
      };
    };
  };
};

// The pull request's last commit and its rollup, from the GraphQL query ./pr-checks.ts sends.
export const rollupOf = (
  response: unknown,
): { oid: string; contexts: RollupContext[]; truncated: boolean } => {
  const commit = (response as RollupResponse).data.repository.pullRequest.commits.nodes[0]?.commit;
  if (commit === undefined) {
    throw new Error('the pull request has no commit');
  }
  const contexts = commit.statusCheckRollup?.contexts;
  return {
    oid: commit.oid,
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
