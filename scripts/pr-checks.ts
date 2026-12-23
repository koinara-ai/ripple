// The merge gate for any pull request, release PRs included: waits until the checks main's ruleset
// requires have finished in the pull request's status rollup, the check runs GitHub links to it and
// its head's commit statuses, then exits 0 when they all passed, and 1 when one failed, a run
// awaits a person's approval, `gh` kept failing, or the pull request conflicts with main (rules in
// ./required-checks.ts). Read-only; needs `gh` logged in.
//   bun run pr:checks <number> && gh pr merge <number> --squash
// A dispatched run's check runs are linked to no pull request: the ruleset counts only what the
// rollup holds, so the gate reads that, never the head's raw check runs (#65, ADR 0034).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runOrThrow } from './processes';
import {
  requiredChecks,
  requiredChecksVerdict,
  retrying,
  rollupOf,
  type Verdict,
  verdictLine,
  type WorkflowRun,
} from './required-checks';

// A transient error is retried with a growing pause; one that persists ends the gate with exit 1 (#480).
const gh = (args: string[]) =>
  retrying(async () => (await runOrThrow(['gh', ...args])).stdout, [1000, 2000, 4000], Bun.sleep);

const pr = Bun.argv[2] ?? '';
if (!/^\d+$/.test(pr)) {
  console.error('usage: bun run pr:checks <pull request number>');
  process.exit(2);
}

const rollupQuery = `query($owner: String!, $repo: String!, $pr: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      headRefName
      isCrossRepository
      commits(last: 1) {
        nodes {
          commit {
            oid
            statusCheckRollup {
              contexts(first: 100) {
                pageInfo { hasNextPage }
                nodes {
                  __typename
                  ... on CheckRun { name databaseId status conclusion checkSuite { app { databaseId } } }
                  ... on StatusContext { context state createdAt creator { __typename login } }
                }
              }
            }
          }
        }
      }
    }
  }
}`;

const ruleset = JSON.parse(
  await readFile(join(import.meta.dir, '..', '.github', 'rulesets', 'main.json'), 'utf8'),
);
const required = requiredChecks(ruleset);
const view = async (): Promise<{ head: string; mergeable: string }> => {
  const { headRefOid, mergeable } = JSON.parse(
    await gh(['pr', 'view', pr, '--json', 'headRefOid,mergeable']),
  );
  return { head: headRefOid, mergeable };
};
try {
  let shown = '';
  let previous: Verdict | null = null;
  for (;;) {
    // The head is read on every poll: a push during the wait replaces it (#430, #438).
    const { head } = await view();
    const rollup = rollupOf(
      JSON.parse(
        await gh([
          'api',
          'graphql',
          '-F',
          'owner={owner}',
          '-F',
          'repo={repo}',
          '-F',
          `pr=${pr}`,
          '-f',
          `query=${rollupQuery}`,
        ]),
      ),
    );
    // --slurp gathers every page into one array of pages.
    const runs: { workflow_runs: WorkflowRun[] }[] = JSON.parse(
      await gh([
        'api',
        '--paginate',
        '--slurp',
        `repos/{owner}/{repo}/actions/runs?head_sha=${head}&per_page=100`,
      ]),
    );
    // Read after the checks: a head that differs now means the checks fetched are of a replaced head.
    const after = await view();
    const { oid, ...rest } = rollup;
    const verdict = requiredChecksVerdict(required, {
      ...rest,
      heads: { before: head, after: after.head, rollup: oid },
      workflowRuns: runs.flatMap((page) => page.workflow_runs),
      previous,
      mergeable: after.mergeable,
    });
    previous = verdict;
    const line = verdictLine(pr, head, verdict);
    if (line !== shown) {
      console.log(line);
      shown = line;
    }
    if (verdict.state !== 'pending') {
      process.exit(verdict.state === 'passed' ? 0 : 1);
    }
    await Bun.sleep(10_000);
  }
} catch (error) {
  console.error(`pull request #${pr}: the gate could not finish: ${(error as Error).message}`);
  process.exit(1);
}
