import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ruleset from '../../.github/rulesets/main.json';
import {
  type Checks,
  type RequiredCheck,
  type RollupCheckRun,
  type RollupStatus,
  releaseBranch,
  requiredChecks,
  requiredChecksVerdict,
  retrying,
  rollupOf,
  verdictLine,
  type WorkflowRun,
} from '../required-checks';

// Read as the gate reads gh's output, untyped JSON.
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8'));
const probeRollup = fixture('probe-pr-67-rollup.json');
const releasePrRuns: { workflow_runs: WorkflowRun[] }[] = fixture(
  'release-pr-64-runs-attempt-1.json',
);

const actions = 15368;
const required = [
  { context: 'validate', integration_id: actions },
  { context: 'secrets', integration_id: actions },
];

let nextId = 1;
const run = (name: string, conclusion: string | null, appId = actions): RollupCheckRun => ({
  __typename: 'CheckRun',
  name,
  databaseId: nextId++,
  status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
  conclusion,
  checkSuite: { app: { databaseId: appId } },
});

let nextSecond = 10;
const status = (context: string, state: string, creator = 'github-actions'): RollupStatus => ({
  __typename: 'StatusContext',
  context,
  state,
  createdAt: `2026-12-23T22:53:${nextSecond++}Z`,
  creator: { __typename: 'Bot', login: creator },
});

const workflow = (name: string, state: string, conclusion: string | null): WorkflowRun => ({
  name,
  html_url: `https://github.com/koinara-ai/ripple/actions/runs/${name}`,
  status: state,
  conclusion,
});
const awaiting = (name: string): WorkflowRun => workflow(name, 'completed', 'action_required');

// One poll's inputs: release-please's own PR, its head unmoved, nothing else unless given.
const checks = (given: Partial<Checks>): Checks => ({
  heads: { before: 'abc', after: 'abc', rollup: 'abc' },
  branch: releaseBranch,
  crossRepository: false,
  contexts: [],
  truncated: false,
  workflowRuns: [],
  previous: null,
  ...given,
});
const verdict = (required: RequiredCheck[], given: Partial<Checks>) =>
  requiredChecksVerdict(required, checks(given));
// A poll that saw only runs awaiting approval, on `polls` polls in a row; 12 makes the next final.
const sawAwaitingFor = (polls: number) => ({
  state: 'pending' as const,
  checks: ['validate'],
  awaiting: { runs: [awaiting('CI')], polls },
});
const sawAwaiting = sawAwaitingFor(12);

describe('requiredChecks', () => {
  it('reads the checks main ruleset requires', () => {
    expect(requiredChecks(ruleset)).toEqual([
      { context: 'validate', integration_id: actions },
      { context: 'secrets', integration_id: actions },
      { context: 'conventional', integration_id: actions },
      { context: 'mutation', integration_id: actions },
    ]);
  });
});

describe('requiredChecksVerdict', () => {
  it('waits for a required check that has no run yet', () => {
    expect(verdict(required, { contexts: [run('validate', 'SUCCESS')] })).toEqual({
      state: 'pending',
      checks: ['secrets'],
    });
  });

  it('passes when every required check succeeded', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('waits for a required check still running', () => {
    const contexts = [run('validate', null), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('fails on a failed required check, even while another still runs', () => {
    const contexts = [run('validate', null), run('secrets', 'FAILURE')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['secrets'],
    });
  });

  it('judges only the latest run of a check, so a re-run replaces a failure', () => {
    const contexts = [
      run('validate', 'FAILURE'),
      run('validate', 'SUCCESS'),
      run('secrets', 'SUCCESS'),
    ];

    expect(verdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('ignores a run of the same name from another app', () => {
    const contexts = [run('validate', 'SUCCESS', 1), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('passes a skipped or neutral required check, and ignores checks it does not require', () => {
    const contexts = [
      run('validate', 'SKIPPED'),
      run('secrets', 'NEUTRAL'),
      run('mutation', 'FAILURE'),
    ];

    expect(verdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('passes a required check present only as a status from the Actions app (#65)', () => {
    const contexts = [status('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('does not count a status of that name from another creator', () => {
    const contexts = [status('validate', 'SUCCESS', 'ivanzamarro'), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('counts no status for an integration other than the Actions app', () => {
    const other = [{ context: 'validate', integration_id: 1 }];

    expect(verdict(other, { contexts: [status('validate', 'SUCCESS')] })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it.each(['FAILURE', 'ERROR'])('fails on a %s status from the Actions app', (state) => {
    const contexts = [status('validate', state), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it.each(['PENDING', 'EXPECTED'])('waits on a %s status from the Actions app', (state) => {
    const contexts = [status('validate', state), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it.each([
    [
      'a failed run beside a passed status',
      run('validate', 'FAILURE'),
      status('validate', 'SUCCESS'),
    ],
    [
      'a failed status beside a passed run',
      run('validate', 'SUCCESS'),
      status('validate', 'FAILURE'),
    ],
  ])('fails closed on %s', (_case, first, second) => {
    const contexts = [first, second, run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it.each([
    [
      'a running check run beside a passed status',
      run('validate', null),
      status('validate', 'SUCCESS'),
    ],
    [
      'a pending status beside a passed run',
      run('validate', 'SUCCESS'),
      status('validate', 'PENDING'),
    ],
  ])('waits on %s', (_case, first, second) => {
    const contexts = [first, second, run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('judges only the latest run of a check, whatever order the rollup lists them in', () => {
    const older = run('validate', 'SUCCESS');
    const contexts = [run('validate', 'FAILURE'), older, run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({ state: 'failed', checks: ['validate'] });
  });

  it('counts no status from a user that a bot of that name would have posted', () => {
    const impostor = {
      ...status('validate', 'SUCCESS'),
      creator: { __typename: 'User', login: 'github-actions' },
    };

    expect(verdict(required, { contexts: [impostor, run('secrets', 'SUCCESS')] })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it.each([
    ['a fork pull request at the release head', { crossRepository: true }],
    ['another branch at the release head', { branch: 'feature/x' }],
  ])('counts no status alone on %s', (_case, pullRequest) => {
    const contexts = [status('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts, ...pullRequest })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('still fails on a status beside a check run on another branch', () => {
    const contexts = [
      run('validate', 'SUCCESS'),
      status('validate', 'FAILURE'),
      run('secrets', 'SUCCESS'),
    ];

    expect(verdict(required, { contexts, branch: 'feature/x' })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it('fails closed on a failed status beside a check run still running', () => {
    const contexts = [
      run('validate', null),
      status('validate', 'FAILURE'),
      run('secrets', 'SUCCESS'),
    ];

    expect(verdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it('counts no status without a creator for an integration that has no status bot', () => {
    const other = [{ context: 'validate', integration_id: 1 }];
    const orphan = { ...status('validate', 'SUCCESS'), creator: null };

    expect(verdict(other, { contexts: [orphan] })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('judges only the latest status of a context, so a later success replaces a failure', () => {
    const contexts = [
      status('validate', 'FAILURE'),
      status('validate', 'SUCCESS'),
      run('secrets', 'SUCCESS'),
    ];

    expect(verdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('judges only the latest status of a context, whatever order the rollup lists them in', () => {
    const earlier = status('validate', 'SUCCESS');
    const contexts = [status('validate', 'FAILURE'), earlier, run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it('waits on the first poll that sees only runs awaiting approval: a dispatch may not be listed yet', () => {
    const workflowRuns = [awaiting('CI'), workflow('Commits', 'completed', 'success')];

    expect(verdict(required, { contexts: [run('secrets', 'SUCCESS')], workflowRuns })).toEqual({
      state: 'pending',
      checks: ['validate'],
      awaiting: { runs: [awaiting('CI')], polls: 1 },
    });
  });

  it.each([
    [1, 2],
    [11, 12],
  ])(
    'keeps waiting after %i polls that saw only runs awaiting approval, counting %i',
    (before, now) => {
      const contexts = [run('secrets', 'SUCCESS')];

      expect(
        verdict(required, {
          contexts,
          workflowRuns: [awaiting('CI')],
          previous: sawAwaitingFor(before),
        }),
      ).toEqual({
        state: 'pending',
        checks: ['validate'],
        awaiting: { runs: [awaiting('CI')], polls: now },
      });
    },
  );

  it('names the runs awaiting approval once 12 polls in a row, two minutes, saw them (#65)', () => {
    const workflowRuns = [awaiting('CI'), workflow('Commits', 'completed', 'success')];

    expect(
      verdict(required, {
        contexts: [run('secrets', 'SUCCESS')],
        workflowRuns,
        previous: sawAwaiting,
      }),
    ).toEqual({ state: 'awaiting approval', runs: [awaiting('CI')], checks: ['validate'] });
  });

  it.each([
    ['nothing', null],
    ['a plain wait', { state: 'pending' as const, checks: ['validate'] }],
  ])('starts counting again when the previous poll saw %s', (_case, previous) => {
    const workflowRuns = [awaiting('CI')];

    expect(
      verdict(required, { contexts: [run('secrets', 'SUCCESS')], workflowRuns, previous }),
    ).toEqual({
      state: 'pending',
      checks: ['validate'],
      awaiting: { runs: [awaiting('CI')], polls: 1 },
    });
  });

  it('names a run whose status, not its conclusion, says it awaits approval', () => {
    const waiting = workflow('CI', 'action_required', null);

    expect(
      verdict(required, {
        contexts: [run('secrets', 'SUCCESS')],
        workflowRuns: [waiting],
        previous: sawAwaiting,
      }),
    ).toEqual({ state: 'awaiting approval', runs: [waiting], checks: ['validate'] });
  });

  it('names only the missing checks as awaiting approval, not a pending one', () => {
    const contexts = [status('secrets', 'PENDING')];

    expect(
      verdict(required, { contexts, workflowRuns: [awaiting('CI')], previous: sawAwaiting }),
    ).toEqual({ state: 'awaiting approval', runs: [awaiting('CI')], checks: ['validate'] });
  });

  it.each(['queued', 'in_progress'])(
    'waits while a run is %s, even with a run awaiting approval',
    (state) => {
      const workflowRuns = [awaiting('CI'), workflow('Commits', state, null)];

      expect(
        verdict(required, {
          contexts: [run('secrets', 'SUCCESS')],
          workflowRuns,
          previous: sawAwaiting,
        }),
      ).toEqual({ state: 'pending', checks: ['validate'] });
    },
  );

  it('waits on a missing check while no run awaits approval', () => {
    const workflowRuns = [workflow('CI', 'completed', 'success')];

    expect(
      verdict(required, {
        contexts: [run('secrets', 'SUCCESS')],
        workflowRuns,
        previous: sawAwaiting,
      }),
    ).toEqual({ state: 'pending', checks: ['validate'] });
  });

  it('waits on a running check rather than call it awaiting approval', () => {
    const contexts = [run('validate', null), run('secrets', 'SUCCESS')];

    expect(
      verdict(required, { contexts, workflowRuns: [awaiting('CI')], previous: sawAwaiting }),
    ).toEqual({ state: 'pending', checks: ['validate'] });
  });

  it('passes while a run awaits approval, when every required check passed', () => {
    const contexts = [run('validate', 'SUCCESS'), status('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts, workflowRuns: [awaiting('Docs site')] })).toEqual({
      state: 'passed',
    });
  });

  it('cannot judge a head whose checks fill more than one page', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(verdict(required, { contexts, truncated: true })).toEqual({
      state: 'truncated',
    });
  });

  it('ends at once when the pull request conflicts with main, while checks still run', () => {
    expect(
      verdict(required, {
        contexts: [run('validate', null)],
        mergeable: 'CONFLICTING',
      }),
    ).toEqual({ state: 'conflicting' });
  });

  it.each(['MERGEABLE', 'UNKNOWN'])('keeps waiting while the pull request is %s', (mergeable) => {
    expect(verdict(required, { contexts: [run('validate', null)], mergeable })).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('waits for the mutation check of the ruleset until it registers on the head (#438)', () => {
    const everyCheck = requiredChecks(ruleset);
    const contexts = ['validate', 'secrets', 'conventional'].map((name) => run(name, 'SUCCESS'));

    expect(verdict(everyCheck, { contexts })).toEqual({
      state: 'pending',
      checks: ['mutation'],
    });
  });

  it('judges no run while the head moved on: its cancelled runs are superseded (#430)', () => {
    const contexts = [run('validate', 'CANCELLED'), run('secrets', 'CANCELLED')];
    const heads = { before: 'abc', after: 'def', rollup: 'abc' };

    expect(verdict(required, { contexts, mergeable: 'MERGEABLE', heads })).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('judges a run cancelled on the head that stayed as failed', () => {
    expect(
      verdict(required, {
        contexts: [run('validate', 'CANCELLED')],
        mergeable: 'MERGEABLE',
      }),
    ).toEqual({ state: 'failed', checks: ['validate'] });
  });

  it('does not pass on a stale head whose checks all passed', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];
    const heads = { before: 'abc', after: 'def', rollup: 'abc' };

    expect(verdict(required, { contexts, heads })).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('waits while the rollup belongs to another commit than the head', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];
    const heads = { before: 'abc', after: 'abc', rollup: 'old' };

    expect(verdict(required, { contexts, heads })).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('judges the probe pull request by the statuses its dispatched run posted, had it been the release PR', () => {
    const { oid, ...rollup } = rollupOf(probeRollup);
    const heads = { before: oid, after: oid, rollup: oid };

    expect(verdict(requiredChecks(ruleset), { ...rollup, heads, branch: releaseBranch })).toEqual({
      state: 'failed',
      checks: ['secrets'],
    });
  });

  it('counts no status alone on the probe pull request itself, whose branch is not release-please branch', () => {
    const { oid, ...rollup } = rollupOf(probeRollup);
    const heads = { before: oid, after: oid, rollup: oid };

    expect(verdict(requiredChecks(ruleset), { ...rollup, heads })).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('names the runs release PR #64 waited on before anyone approved them', () => {
    const workflowRuns: WorkflowRun[] = releasePrRuns.flatMap((page) => page.workflow_runs);
    const approvals = workflowRuns.filter((run) => run.conclusion === 'action_required');
    const everyCheck = ['validate', 'secrets', 'conventional', 'mutation'];
    const polls = [verdict(requiredChecks(ruleset), { workflowRuns })];
    while (polls.length < 13) {
      polls.push(
        verdict(requiredChecks(ruleset), { workflowRuns, previous: polls.at(-1) ?? null }),
      );
    }

    expect(polls.map(({ state }) => state)).toEqual([
      ...Array(12).fill('pending'),
      'awaiting approval',
    ]);
    expect(polls.at(-1)).toEqual({
      state: 'awaiting approval',
      runs: approvals,
      checks: everyCheck,
    });
    expect(approvals.map(({ name }) => name)).toEqual(['CI', 'Docs site', 'Commits', 'Mutation']);
  });
});

describe('rollupOf', () => {
  it('reads the head branch, its commit, its checks and whether more pages follow', () => {
    const rollup = rollupOf(probeRollup);

    expect(rollup.oid).toBe('4745d2d966d7d5c450a885096bddf8c7e8011598');
    expect(rollup.branch).toBe('ci/GH-65-probe');
    expect(rollup.crossRepository).toBe(false);
    expect(rollup.truncated).toBe(false);
    expect(rollup.contexts.map((context) => context.__typename)).toEqual([
      'CheckRun',
      'CheckRun',
      'CheckRun',
      'StatusContext',
      'StatusContext',
    ]);
  });

  type Commit = {
    commit: {
      oid: string;
      statusCheckRollup: {
        contexts: { pageInfo: { hasNextPage: boolean }; nodes: never[] };
      } | null;
    };
  };
  const answer = (commits: Commit[]) => ({
    data: {
      repository: {
        pullRequest: {
          headRefName: releaseBranch,
          isCrossRepository: true,
          commits: { nodes: commits },
        },
      },
    },
  });

  it('reads a commit with no checks yet as an empty rollup', () => {
    const empty = answer([{ commit: { oid: 'abc', statusCheckRollup: null } }]);

    expect(rollupOf(empty)).toEqual({
      oid: 'abc',
      branch: releaseBranch,
      crossRepository: true,
      contexts: [],
      truncated: false,
    });
  });

  it('says when the rollup has more pages than the one read', () => {
    const contexts = { pageInfo: { hasNextPage: true }, nodes: [] };
    const long = answer([{ commit: { oid: 'abc', statusCheckRollup: { contexts } } }]);

    expect(rollupOf(long).truncated).toBe(true);
  });

  it('refuses a pull request with no commit rather than judge nothing', () => {
    expect(() => rollupOf(answer([]))).toThrow('the pull request has no commit');
  });

  it.each([
    ['no data', {}],
    ['no repository', { data: { repository: null } }],
    ['no pull request', { data: { repository: { pullRequest: null } } }],
  ])('refuses an answer with %s', (_case, response) => {
    expect(() => rollupOf(response)).toThrow('the answer holds no pull request');
  });
});

describe('verdictLine', () => {
  it('names the runs awaiting approval and the checks missing', () => {
    const verdict = {
      state: 'awaiting approval' as const,
      runs: [awaiting('CI'), awaiting('Commits')],
      checks: ['validate', 'conventional'],
    };

    expect(verdictLine(64, 'abc', verdict)).toBe(
      'pull request #64: awaiting approval: CI https://github.com/koinara-ai/ripple/actions/runs/CI, ' +
        'Commits https://github.com/koinara-ai/ripple/actions/runs/Commits; missing: validate, conventional',
    );
  });

  it.each([
    [{ state: 'passed' as const }, 'pull request #64: every required check passed on abc'],
    [
      { state: 'pending' as const, checks: ['validate', 'secrets'] },
      'pull request #64: pending: validate, secrets',
    ],
    [{ state: 'failed' as const, checks: ['mutation'] }, 'pull request #64: failed: mutation'],
    [
      { state: 'conflicting' as const },
      'pull request #64: conflicts with main: rebase it on origin/main, then run the gate again',
    ],
    [
      { state: 'truncated' as const },
      'pull request #64: abc has more checks than one page holds, so the gate cannot judge them',
    ],
  ])('says %j as one line', (verdict, line) => {
    expect(verdictLine(64, 'abc', verdict)).toBe(line);
  });
});

describe('retrying', () => {
  const noSleep = async () => {};

  it('returns the first success without waiting', async () => {
    const waits: number[] = [];
    const value = await retrying(
      async () => 'ok',
      [1, 2],
      async (ms) => void waits.push(ms),
    );
    expect(value).toBe('ok');
    expect(waits).toEqual([]);
  });

  it('retries a transient error, backing off by the given delays', async () => {
    const waits: number[] = [];
    let calls = 0;
    const value = await retrying(
      async () => {
        calls++;
        if (calls < 3) {
          throw new Error('can’t assign requested address');
        }
        return calls;
      },
      [1, 2, 4],
      async (ms) => void waits.push(ms),
    );
    expect(value).toBe(3);
    expect(waits).toEqual([1, 2]);
  });

  it('throws, naming the attempts and the last error, when every attempt fails', async () => {
    let calls = 0;
    const failing = retrying(
      async () => {
        throw new Error(`boom ${++calls}`);
      },
      [1, 2],
      noSleep,
    );
    await expect(failing).rejects.toThrow('failed after 3 attempts: boom 3');
  });
});
