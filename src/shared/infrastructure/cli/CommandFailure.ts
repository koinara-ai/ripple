// A command that cannot finish: its message goes to stderr and its exit code to the shell (ADR 0013).
export type ExitCode = 0 | 1 | 2 | 3;

export class CommandFailure extends Error {
  constructor(
    message: string,
    readonly exitCode: ExitCode,
  ) {
    super(message);
    this.name = 'CommandFailure';
  }
}

export type CommandOutput = { stdout: string; stderr: string };
