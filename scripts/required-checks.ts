// The check runs main's ruleset requires, judged on a commit the way the ruleset judges them. A
// release PR's checks are dispatched runs that `gh pr checks` does not list (#319), so the merge
// gate reads the head commit's check runs instead (./pr-checks.ts).

export type RequiredCheck = { context: string; integration_id: number };

export type CheckRun = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  app: { id: number } | null;
};

export type Verdict =
  | { state: 'passed' }
  | { state: 'pending'; checks: string[] }
  | { state: 'failed'; checks: string[] }
  | { state: 'conflicting' };

type Ruleset = { rules: { type: string; parameters?: { required_status_checks?: unknown } }[] };

export const requiredChecks = (ruleset: Ruleset): RequiredCheck[] =>
  ruleset.rules.flatMap((rule) =>
    rule.type === 'required_status_checks'
      ? ((rule.parameters?.required_status_checks ?? []) as RequiredCheck[])
      : [],
  );

// The conclusions a required check passes with.
const passing = new Set(['success', 'neutral', 'skipped']);

// `mergeable` is the pull request's, as `gh pr view --json mergeable` gives it: a conflict needs a
// rebase, which reruns every check, so waiting for the current ones is wasted. `headMoved` says a push
// replaced the head the runs belong to: they are superseded (a newer push cancels them, #430), and
// even a pass on them is not the new head's (#438), so nothing is judged until the next poll.
export const requiredChecksVerdict = (
  required: RequiredCheck[],
  runs: CheckRun[],
  mergeable?: string,
  headMoved = false,
): Verdict => {
  if (headMoved) {
    return { state: 'pending', checks: required.map(({ context }) => context) };
  }
  if (mergeable === 'CONFLICTING') {
    return { state: 'conflicting' };
  }
  // A re-run adds a newer run of the same name: only the latest counts.
  const latest = (check: RequiredCheck): CheckRun | undefined =>
    runs
      .filter((run) => run.name === check.context && run.app?.id === check.integration_id)
      .sort((a, b) => b.id - a.id)[0];
  const judged = required.map((check) => ({ name: check.context, run: latest(check) }));
  const failed = judged.filter(
    ({ run }) => run?.status === 'completed' && !passing.has(run.conclusion ?? ''),
  );
  if (failed.length > 0) {
    return { state: 'failed', checks: failed.map(({ name }) => name) };
  }
  const waiting = judged.filter(({ run }) => run?.status !== 'completed');
  return waiting.length > 0
    ? { state: 'pending', checks: waiting.map(({ name }) => name) }
    : { state: 'passed' };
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
