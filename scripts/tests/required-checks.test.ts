import { describe, expect, it } from 'bun:test';
import ruleset from '../../.github/rulesets/main.json';
import {
  type RollupCheckRun,
  type RollupStatus,
  requiredChecks,
  requiredChecksVerdict,
  retrying,
  rollupOf,
  verdictLine,
  type WorkflowRun,
} from '../required-checks';
import probeRollup from './fixtures/probe-pr-67-rollup.json';
import releasePrRuns from './fixtures/release-pr-64-runs-attempt-1.json';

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
  creator: { login: creator },
});

const workflow = (name: string, state: string, conclusion: string | null): WorkflowRun => ({
  name,
  html_url: `https://github.com/koinara-ai/ripple/actions/runs/${name}`,
  status: state,
  conclusion,
});
const awaiting = (name: string): WorkflowRun => workflow(name, 'completed', 'action_required');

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
    expect(requiredChecksVerdict(required, { contexts: [run('validate', 'SUCCESS')] })).toEqual({
      state: 'pending',
      checks: ['secrets'],
    });
  });

  it('passes when every required check succeeded', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('waits for a required check still running', () => {
    const contexts = [run('validate', null), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('fails on a failed required check, even while another still runs', () => {
    const contexts = [run('validate', null), run('secrets', 'FAILURE')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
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

    expect(requiredChecksVerdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('ignores a run of the same name from another app', () => {
    const contexts = [run('validate', 'SUCCESS', 1), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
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

    expect(requiredChecksVerdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('passes a required check present only as a status from the Actions app (#65)', () => {
    const contexts = [status('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('does not count a status of that name from another creator', () => {
    const contexts = [status('validate', 'SUCCESS', 'ivanzamarro'), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('counts no status for an integration other than the Actions app', () => {
    const other = [{ context: 'validate', integration_id: 1 }];

    expect(requiredChecksVerdict(other, { contexts: [status('validate', 'SUCCESS')] })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it.each(['FAILURE', 'ERROR'])('fails on a %s status from the Actions app', (state) => {
    const contexts = [status('validate', state), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it.each(['PENDING', 'EXPECTED'])('waits on a %s status from the Actions app', (state) => {
    const contexts = [status('validate', state), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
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

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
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

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('fails closed on a failed status beside a check run still running', () => {
    const contexts = [
      run('validate', null),
      status('validate', 'FAILURE'),
      run('secrets', 'SUCCESS'),
    ];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it('counts no status without a creator for an integration that has no status bot', () => {
    const other = [{ context: 'validate', integration_id: 1 }];
    const orphan = { ...status('validate', 'SUCCESS'), creator: null };

    expect(requiredChecksVerdict(other, { contexts: [orphan] })).toEqual({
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

    expect(requiredChecksVerdict(required, { contexts })).toEqual({ state: 'passed' });
  });

  it('judges only the latest status of a context, whatever order the rollup lists them in', () => {
    const earlier = status('validate', 'SUCCESS');
    const contexts = [status('validate', 'FAILURE'), earlier, run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts })).toEqual({
      state: 'failed',
      checks: ['validate'],
    });
  });

  it('names the runs awaiting approval when a check is missing and nothing else runs (#65)', () => {
    const workflowRuns = [awaiting('CI'), workflow('Commits', 'completed', 'success')];

    expect(
      requiredChecksVerdict(required, { contexts: [run('secrets', 'SUCCESS')], workflowRuns }),
    ).toEqual({
      state: 'awaiting approval',
      runs: [awaiting('CI')],
      checks: ['validate'],
    });
  });

  it('names a run whose status, not its conclusion, says it awaits approval', () => {
    const waiting = workflow('CI', 'action_required', null);

    expect(
      requiredChecksVerdict(required, {
        contexts: [run('secrets', 'SUCCESS')],
        workflowRuns: [waiting],
      }),
    ).toEqual({ state: 'awaiting approval', runs: [waiting], checks: ['validate'] });
  });

  it.each(['queued', 'in_progress'])(
    'waits while a run is %s, even with a run awaiting approval',
    (state) => {
      const workflowRuns = [awaiting('CI'), workflow('Commits', state, null)];

      expect(
        requiredChecksVerdict(required, { contexts: [run('secrets', 'SUCCESS')], workflowRuns }),
      ).toEqual({
        state: 'pending',
        checks: ['validate'],
      });
    },
  );

  it('waits on a missing check while no run awaits approval', () => {
    const workflowRuns = [workflow('CI', 'completed', 'success')];

    expect(
      requiredChecksVerdict(required, { contexts: [run('secrets', 'SUCCESS')], workflowRuns }),
    ).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('waits on a running check rather than call it awaiting approval', () => {
    const contexts = [run('validate', null), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts, workflowRuns: [awaiting('CI')] })).toEqual({
      state: 'pending',
      checks: ['validate'],
    });
  });

  it('passes while a run awaits approval, when every required check passed', () => {
    const contexts = [run('validate', 'SUCCESS'), status('secrets', 'SUCCESS')];

    expect(
      requiredChecksVerdict(required, { contexts, workflowRuns: [awaiting('Docs site')] }),
    ).toEqual({
      state: 'passed',
    });
  });

  it('cannot judge a head whose checks fill more than one page', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts, truncated: true })).toEqual({
      state: 'truncated',
    });
  });

  it('ends at once when the pull request conflicts with main, while checks still run', () => {
    expect(
      requiredChecksVerdict(required, {
        contexts: [run('validate', null)],
        mergeable: 'CONFLICTING',
      }),
    ).toEqual({ state: 'conflicting' });
  });

  it.each(['MERGEABLE', 'UNKNOWN'])('keeps waiting while the pull request is %s', (mergeable) => {
    expect(
      requiredChecksVerdict(required, { contexts: [run('validate', null)], mergeable }),
    ).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('waits for the mutation check of the ruleset until it registers on the head (#438)', () => {
    const everyCheck = requiredChecks(ruleset);
    const contexts = ['validate', 'secrets', 'conventional'].map((name) => run(name, 'SUCCESS'));

    expect(requiredChecksVerdict(everyCheck, { contexts })).toEqual({
      state: 'pending',
      checks: ['mutation'],
    });
  });

  it('judges no run while the head moved on: its cancelled runs are superseded (#430)', () => {
    const contexts = [run('validate', 'CANCELLED'), run('secrets', 'CANCELLED')];

    expect(
      requiredChecksVerdict(required, { contexts, mergeable: 'MERGEABLE', headMoved: true }),
    ).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('judges a run cancelled on the head that stayed as failed', () => {
    expect(
      requiredChecksVerdict(required, {
        contexts: [run('validate', 'CANCELLED')],
        mergeable: 'MERGEABLE',
      }),
    ).toEqual({ state: 'failed', checks: ['validate'] });
  });

  it('does not pass on a stale head whose checks all passed', () => {
    const contexts = [run('validate', 'SUCCESS'), run('secrets', 'SUCCESS')];

    expect(requiredChecksVerdict(required, { contexts, headMoved: true }).state).toBe('pending');
  });

  it('passes the probe pull request, whose CI checks are statuses of a dispatched run (#65)', () => {
    const { contexts, truncated } = rollupOf(probeRollup);

    expect(requiredChecksVerdict(requiredChecks(ruleset), { contexts, truncated })).toEqual({
      state: 'passed',
    });
  });

  it('names the runs release PR #64 waited on before anyone approved them', () => {
    const workflowRuns = releasePrRuns.flatMap((page) => page.workflow_runs);

    const verdict = requiredChecksVerdict(requiredChecks(ruleset), { contexts: [], workflowRuns });

    expect(verdict).toMatchObject({
      state: 'awaiting approval',
      checks: ['validate', 'secrets', 'conventional', 'mutation'],
    });
    expect(verdict.state === 'awaiting approval' && verdict.runs.map(({ name }) => name)).toEqual([
      'CI',
      'Docs site',
      'Commits',
      'Mutation',
    ]);
  });
});

describe('rollupOf', () => {
  it('reads the head commit, its checks and whether more pages follow', () => {
    const rollup = rollupOf(probeRollup);

    expect(rollup.oid).toBe('e5b352b6f335cc9ac7fdcce4ba7f235c4b8ab072');
    expect(rollup.truncated).toBe(false);
    expect(rollup.contexts.map((context) => context.__typename)).toEqual([
      'CheckRun',
      'CheckRun',
      'CheckRun',
      'StatusContext',
      'StatusContext',
    ]);
  });

  it('reads a commit with no checks yet as an empty rollup', () => {
    const empty = {
      data: {
        repository: {
          pullRequest: {
            commits: { nodes: [{ commit: { oid: 'abc', statusCheckRollup: null } }] },
          },
        },
      },
    };

    expect(rollupOf(empty)).toEqual({ oid: 'abc', contexts: [], truncated: false });
  });

  it('refuses a pull request with no commit rather than judge nothing', () => {
    const none = { data: { repository: { pullRequest: { commits: { nodes: [] } } } } };

    expect(() => rollupOf(none)).toThrow('the pull request has no commit');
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
