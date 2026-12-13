import { describe, expect, it } from 'bun:test';
import ruleset from '../../.github/rulesets/main.json';
import { type CheckRun, requiredChecks, requiredChecksVerdict, retrying } from '../required-checks';

const actions = 15368;
const required = [
  { context: 'validate', integration_id: actions },
  { context: 'secrets', integration_id: actions },
];

let nextId = 1;
const run = (name: string, conclusion: string | null, appId = actions): CheckRun => ({
  id: nextId++,
  name,
  status: conclusion === null ? 'in_progress' : 'completed',
  conclusion,
  app: { id: appId },
});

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
    expect(requiredChecksVerdict(required, [run('validate', 'success')])).toEqual({
      state: 'pending',
      checks: ['secrets'],
    });
  });

  it('passes when every required check succeeded', () => {
    expect(
      requiredChecksVerdict(required, [run('validate', 'success'), run('secrets', 'success')]),
    ).toEqual({ state: 'passed' });
  });

  it('waits for a required check still running', () => {
    expect(
      requiredChecksVerdict(required, [run('validate', null), run('secrets', 'success')]),
    ).toEqual({ state: 'pending', checks: ['validate'] });
  });

  it('fails on a failed required check, even while another still runs', () => {
    expect(
      requiredChecksVerdict(required, [run('validate', null), run('secrets', 'failure')]),
    ).toEqual({ state: 'failed', checks: ['secrets'] });
  });

  it('judges only the latest run of a check, so a re-run replaces a failure', () => {
    expect(
      requiredChecksVerdict(required, [
        run('validate', 'failure'),
        run('validate', 'success'),
        run('secrets', 'success'),
      ]),
    ).toEqual({ state: 'passed' });
  });

  it('ignores a run of the same name from another app', () => {
    expect(
      requiredChecksVerdict(required, [run('validate', 'success', 1), run('secrets', 'success')]),
    ).toEqual({ state: 'pending', checks: ['validate'] });
  });

  it('passes a skipped or neutral required check, and ignores checks it does not require', () => {
    expect(
      requiredChecksVerdict(required, [
        run('validate', 'skipped'),
        run('secrets', 'neutral'),
        run('mutation', 'failure'),
      ]),
    ).toEqual({ state: 'passed' });
  });

  it('ends at once when the pull request conflicts with main, while checks still run', () => {
    expect(requiredChecksVerdict(required, [run('validate', null)], 'CONFLICTING')).toEqual({
      state: 'conflicting',
    });
  });

  it.each(['MERGEABLE', 'UNKNOWN'])('keeps waiting while the pull request is %s', (mergeable) => {
    expect(requiredChecksVerdict(required, [run('validate', null)], mergeable)).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('waits for the mutation check of the ruleset until it registers on the head (#438)', () => {
    const everyCheck = requiredChecks(ruleset);
    const registered = ['validate', 'secrets', 'conventional'].map((name) => run(name, 'success'));
    expect(requiredChecksVerdict(everyCheck, registered)).toEqual({
      state: 'pending',
      checks: ['mutation'],
    });
  });

  it('judges no run while the head moved on: its cancelled runs are superseded (#430)', () => {
    const cancelled = [run('validate', 'cancelled'), run('secrets', 'cancelled')];
    expect(requiredChecksVerdict(required, cancelled, 'MERGEABLE', true)).toEqual({
      state: 'pending',
      checks: ['validate', 'secrets'],
    });
  });

  it('judges a run cancelled on the head that stayed as failed', () => {
    expect(
      requiredChecksVerdict(required, [run('validate', 'cancelled')], 'MERGEABLE', false),
    ).toEqual({ state: 'failed', checks: ['validate'] });
  });

  it('does not pass on a stale head whose checks all passed', () => {
    const passed = [run('validate', 'success'), run('secrets', 'success')];
    expect(requiredChecksVerdict(required, passed, 'MERGEABLE', true).state).toBe('pending');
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
