// A command that cannot finish: its message goes to stderr and its exit code to the shell (ADR 0013).
// A `ripple apply` that SIGINT or SIGTERM interrupted exits 128 plus the signal's number: 130 or
// 143 (ADR 0024).
export const exitCodes = [0, 1, 2, 3, 130, 143] as const;

export type ExitCode = (typeof exitCodes)[number];

// The signals that stop an apply at its next step, and its exit for each: 128 plus the signal's
// number, as a shell reports a process the signal killed. runCli listens to exactly these.
export const stopSignals: ReadonlyMap<NodeJS.Signals, ExitCode> = new Map([
  ['SIGINT', 130],
  ['SIGTERM', 143],
]);

// A refusal that `ripple call` prints also has JSON for stdout (ADR 0045).
export class CommandFailure extends Error {
  constructor(
    message: string,
    readonly exitCode: ExitCode,
    readonly stdout = '',
  ) {
    super(message);
    this.name = 'CommandFailure';
  }
}

export type CommandOutput = { stdout: string; stderr: string };
