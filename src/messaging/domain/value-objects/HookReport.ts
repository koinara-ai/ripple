// How a command hook ended: a status or the signal that stopped it.
export type HookEnding = { status: number } | { signal: string };

// What happened when a command hook ran (ADR 0025, "Who judges"), as the command-hooks adapter
// saw it. A start failure, a timeout or a passed stdout cap ends the report whatever the process
// did next, so the verdict is the same on every run. Stdout is kept as bytes, up to the cap, so
// the verdict judges its encoding too; stderr as text, up to 8 KiB.
export type HookHappening =
  | { happened: 'not-started' }
  | { happened: 'timed-out'; afterMs: number }
  | { happened: 'passed-cap' }
  | { happened: 'ended'; ending: HookEnding; stdout: Uint8Array; stderr: string };

export class HookReport {
  private constructor(readonly happening: HookHappening) {}

  static notStarted(): HookReport {
    return new HookReport({ happened: 'not-started' });
  }

  static timedOut(afterMs: number): HookReport {
    return new HookReport({ happened: 'timed-out', afterMs });
  }

  static passedCap(): HookReport {
    return new HookReport({ happened: 'passed-cap' });
  }

  static ended(ended: { ending: HookEnding; stdout: Uint8Array; stderr: string }): HookReport {
    // Stryker disable next-line StringLiteral: the verdict reads every other happening by name and this one as the rest
    return new HookReport({ happened: 'ended', ...ended });
  }
}
