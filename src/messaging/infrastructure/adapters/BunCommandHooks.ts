import { MessageMapper } from '@/messaging/application/MessageMapper';
import type { CommandHookRun, CommandHooks } from '@/messaging/application/ports/CommandHooks';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { HookRun, type Piped, type Timer } from './HookRun';

export type BunCommandHooksSettings = {
  // The daemon's version, which every input names.
  version: string;
  // Where every hook runs: the folder that holds ripple.toml (ADR 0025, "Process"). A daemon that
  // reads no file has none, and runs no command hook.
  workingDirectory: string;
  // How long a hook has to end after SIGTERM before SIGKILL: 1,000 ms in the daemon.
  graceMs: number;
  log: (line: string) => void;
  // Starts the timeout and the end of the grace: setTimeout in the daemon; a test fires them.
  timer?: Timer;
};

// Runs a command hook as a process (ADR 0025, "The contract of a command hook"): `run` as argv,
// never through a shell, in a process group of its own, the input on stdin, with the daemon's
// environment plus RIPPLE_HOOK and RIPPLE_ON and never an agent's token. Each run's life is a
// HookRun; the daemon's stop ends every one still running.
export class BunCommandHooks implements CommandHooks {
  private readonly running = new Map<HookRun, Promise<void>>();
  private isStopping = false;

  constructor(private readonly settings: BunCommandHooksSettings) {}

  // Once the daemon stops, no hook starts: one that would is a hook that could not start, judged
  // by its on_failure, so a chain going on after a killed hook cannot hold the stop.
  async run(command: CommandHookRun): Promise<HookReport> {
    if (this.isStopping) {
      this.log(`hook ${command.hook.name.value} did not start: the daemon is stopping`);
      return HookReport.notStarted();
    }
    const spawned = this.spawn(command);
    if (spawned === undefined) {
      return HookReport.notStarted();
    }
    const run = new HookRun(command, spawned, this.settings);
    const { report, finished } = run.start();
    this.running.set(run, finished);
    // Stryker disable next-line ArrowFunction: only memory tells it apart; endAll passes a finished run unchanged
    void finished.then(() => this.running.delete(run));
    // A gate's sender waits on the report, which comes at the timeout; an audit hook's queue waits
    // until the process group has ended too, so one audit hook never runs twice at once (ADR 0025).
    return 'event' in command ? finished.then(() => report) : report;
  }

  // Ends every hook group still running, and resolves once each run has ended.
  async endAll(): Promise<void> {
    this.isStopping = true;
    for (const run of this.running.keys()) {
      run.kill();
    }
    await Promise.all(this.running.values());
  }

  // The input goes as a Blob, which Bun writes in the background: a hook that never reads it is
  // judged by its exit and output, and its broken pipe never reaches the daemon (measured on
  // Linux, where a piped write's EPIPE escaped as an unhandled rejection). `detached` gives the
  // hook a process group of its own (measured on macOS and Linux with Bun 1.4.5).
  private spawn(command: CommandHookRun): Piped | undefined {
    const { hook } = command;
    const { RIPPLE_TOKEN: _token, ...environment } = process.env;
    try {
      return Bun.spawn([...hook.run], {
        cwd: this.settings.workingDirectory,
        env: { ...environment, RIPPLE_HOOK: hook.name.value, RIPPLE_ON: hook.point },
        stdin: new Blob([this.inputOf(command)]),
        stdout: 'pipe',
        stderr: 'pipe',
        detached: true,
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.log(`hook ${hook.name.value} could not start: ${Reason.cleaned(why, 500)}`);
      return undefined;
    }
  }

  private inputOf(command: CommandHookRun): string {
    const { hook } = command;
    return JSON.stringify({
      ripple: this.settings.version,
      hook: hook.name.value,
      on: hook.point,
      message:
        'event' in command
          ? command.event
          : { ...MessageMapper.toHookFields(command.message), body: command.message.body.value },
    });
  }

  private log(line: string): void {
    try {
      this.settings.log(line);
    } catch {
      // The log is best effort: a broken one must not change how a hook is judged.
    }
  }
}
