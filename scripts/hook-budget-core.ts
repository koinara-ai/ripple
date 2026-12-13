// The rules of the hook budget probe (ADR 0025, "Performance budget"): the percentiles of the
// timed runs, the comparison of /bin/cat's p95 with the budget, and the check that each fixture's
// report became the verdict the probe expects before any number counts. The entry,
// hook-budget.ts, runs the hooks and prints.

export const budgetMs = 10;

export type Percentiles = { p50: number; p95: number; p99: number };

export type Measured = { hook: string; percentiles: Percentiles };

export type Machine = { bun: string; os: string; release: string; cpu: string; cores: number };

// The nearest-rank percentile of the samples: the smallest one that at least p percent of the
// samples are less than or equal to.
export const percentile = (samples: readonly number[], p: number): number => {
  if (samples.length === 0) {
    throw new Error('A percentile needs at least one sample.');
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(rank, 1) - 1] as number;
};

export const percentilesOf = (samples: readonly number[]): Percentiles => ({
  p50: percentile(samples, 50),
  p95: percentile(samples, 95),
  p99: percentile(samples, 99),
});

// Runs a hook `warmUps` times untimed, then `timedRuns` times, each timed on the given clock in
// milliseconds, and gives the percentiles of the timed runs.
export const measure = async ({
  run,
  now,
  warmUps,
  timedRuns,
}: {
  run: () => Promise<unknown>;
  now: () => number;
  warmUps: number;
  timedRuns: number;
}): Promise<Percentiles> => {
  for (let index = 0; index < warmUps; index += 1) {
    await run();
  }
  const samples: number[] = [];
  for (let index = 0; index < timedRuns; index += 1) {
    const started = now();
    await run();
    samples.push(now() - started);
  }
  return percentilesOf(samples);
};

// Ripple's own overhead is within the budget when /bin/cat's p95 is at most the budget.
export const isWithinBudget = (catP95: number): boolean => catP95 <= budgetMs;

// The probe measures nothing unless /bin/cat's echo is a failure and the sh script's answer an
// allow: otherwise it would time hooks that do not do what the budget rests on.
export const expectationProblems = (verdicts: { cat: string; sh: string }): string[] => [
  ...(verdicts.cat === 'fail' ? [] : [`/bin/cat's echo was ${verdicts.cat}, not a failure.`]),
  ...(verdicts.sh === 'allow' ? [] : [`The sh script's answer was ${verdicts.sh}, not an allow.`]),
];

const milliseconds = (value: number) => `${value.toFixed(1)} ms`;

export const report = (machine: Machine, measured: readonly Measured[]): string[] => {
  const cat = measured.find(({ hook }) => hook === '/bin/cat');
  if (cat === undefined) {
    throw new Error('The probe measured no /bin/cat run.');
  }
  const verdict = isWithinBudget(cat.percentiles.p95) ? 'within' : 'over';
  return [
    `Bun ${machine.bun} on ${machine.os} ${machine.release}, ${machine.cpu} (${machine.cores} cores)`,
    '| Hook | p50 | p95 | p99 |',
    '| --- | --- | --- | --- |',
    ...measured.map(
      ({ hook, percentiles: { p50, p95, p99 } }) =>
        `| ${hook} | ${milliseconds(p50)} | ${milliseconds(p95)} | ${milliseconds(p99)} |`,
    ),
    `/bin/cat's p95 of ${milliseconds(cat.percentiles.p95)} is ${verdict} the budget of ${budgetMs} ms.`,
  ];
};
