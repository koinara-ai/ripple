import { describe, expect, it } from 'bun:test';
import {
  expectationProblems,
  isWithinBudget,
  measure,
  percentile,
  percentilesOf,
  report,
} from '../hook-budget-core';

const machine = { bun: '1.4.5', os: 'Linux', release: '6.8.0', cpu: 'AMD EPYC', cores: 4 };

describe('The hook budget probe', () => {
  it('takes the nearest-rank percentiles of the samples, in any order', () => {
    const samples = Array.from({ length: 100 }, (_, index) => 100 - index);

    expect(percentilesOf(samples)).toEqual({ p50: 50, p95: 95, p99: 99 });
    expect(percentile([7], 99)).toBe(7);
    expect(percentile([3, 1, 2], 50)).toBe(2);
  });

  it('times only the runs after the warm-up, each on the clock', async () => {
    let runs = 0;
    const readings = [0, 3, 10, 11, 20, 22];

    const percentiles = await measure({
      run: async () => {
        runs += 1;
      },
      now: () => readings.shift() ?? Number.NaN,
      warmUps: 2,
      timedRuns: 3,
    });

    expect(runs).toBe(5);
    expect(readings).toEqual([]);
    expect(percentiles).toEqual({ p50: 2, p95: 3, p99: 3 });
  });

  it('refuses a percentile of no sample', () => {
    expect(() => percentile([], 50)).toThrow('A percentile needs at least one sample.');
  });

  it.each([
    [10, true],
    [9.99, true],
    [10.01, false],
  ])("judges /bin/cat's p95 of %d ms within the budget: %p", (p95, within) => {
    expect(isWithinBudget(p95)).toBe(within);
  });

  it.each([
    [{ cat: 'fail', sh: 'allow' }, []],
    [{ cat: 'allow', sh: 'allow' }, ["/bin/cat's echo was allow, not a failure."]],
    [{ cat: 'fail', sh: 'fail' }, ["The sh script's answer was fail, not an allow."]],
  ])('reports nothing unless each fixture gave its expected verdict (%j)', (verdicts, problems) => {
    expect(expectationProblems(verdicts)).toEqual(problems);
  });

  it('prints the machine, a row for each hook and the comparison with the budget', () => {
    const lines = report(machine, [
      { hook: '/bin/cat', percentiles: { p50: 2.44, p95: 10.04, p99: 12 } },
      { hook: 'sh', percentiles: { p50: 9.6, p95: 17.6, p99: 35.8 } },
    ]);

    expect(lines).toEqual([
      'Bun 1.4.5 on Linux 6.8.0, AMD EPYC (4 cores)',
      '| Hook | p50 | p95 | p99 |',
      '| --- | --- | --- | --- |',
      '| /bin/cat | 2.4 ms | 10.0 ms | 12.0 ms |',
      '| sh | 9.6 ms | 17.6 ms | 35.8 ms |',
      "/bin/cat's p95 of 10.0 ms is over the budget of 10 ms.",
    ]);
  });

  it('refuses to report without a /bin/cat run', () => {
    expect(() => report(machine, [])).toThrow('The probe measured no /bin/cat run.');
  });
});
