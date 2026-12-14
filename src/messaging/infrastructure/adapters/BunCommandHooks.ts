import { MessageMapper } from '@/messaging/application/MessageMapper';
import type { CommandHookRun, CommandHooks } from '@/messaging/application/ports/CommandHooks';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { HookRun, type Piped, realTimer, type Timer } from './HookRun';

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
  // How many hook processes may run at once: runningHookCap in the daemon; a test gives fewer.
  slots?: number;
  // Milliseconds from a fixed point, to measure a wait for a slot: performance.now in the daemon.
  now?: () => number;
};

// The most hook processes the daemon runs at once. Each holds two descriptors in the daemon while
// it runs, its stdout and stderr pipes (measured with lsof on Bun 1.4.5, macOS: its stdin Blob is
// written and closed). 32 of them take 64 of the 256 descriptors a daemon that launchd starts may
// have (`launchctl limit maxfiles`), and leave the rest for the store, the listener and its
// connections. A run past it waits for a slot (ADR 0025).
const runningHookCap = 32;

type SlotOutcome = 'taken' | 'timed-out' | 'stopped';
type Slot = { slot: SlotOutcome; waitedMs: number };

// Runs a command hook as a process (ADR 0025, "The contract of a command hook"): `run` as argv,
// never through a shell, in a process group of its own, the input on stdin, with the daemon's
// environment plus RIPPLE_HOOK and RIPPLE_ON and never an agent's token. Each run's life is a
// HookRun; the daemon's stop ends every one still running.
export class BunCommandHooks implements CommandHooks {
  private readonly running = new Map<HookRun, Promise<void>>();
  private isStopping = false;
  // Invariant: every slot taken is given back exactly once, whatever ends its run: an exit, a
  // timeout kill, a passed stdout cap, a spawn failure, a slot handed over at or past the run's
  // deadline, or a stop after the hand-over. A run that times out while it waits took none.
  private taken = 0;
  // Who waits for a slot, oldest first: a freed slot goes to the first, still taken.
  private waiting: ((outcome: SlotOutcome) => void)[] = [];
  private readonly slots: number;
  private readonly timer: Timer;
  private readonly now: () => number;

  constructor(private readonly settings: BunCommandHooksSettings) {
    this.slots = settings.slots ?? runningHookCap;
    this.timer = settings.timer ?? realTimer;
    this.now = settings.now ?? (() => performance.now());
  }

  // Once the daemon stops, no hook starts: one that would is a hook that could not start, judged
  // by its on_failure, so a chain going on after a killed hook cannot hold the stop.
  async run(command: CommandHookRun): Promise<HookReport> {
    const { name, timeoutMs } = command.hook;
    const found = this.takeSlot(timeoutMs);
    // Awaited only when it waits: a free slot starts the run as it is asked.
    const { slot, waitedMs } = found instanceof Promise ? await found : found;
    const leftMs = timeoutMs - waitedMs;
    // A stop before the run, while it waited, or as its slot was handed over, starts nothing:
    // endAll sets isStopping before it wakes the waiting runs.
    if (this.isStopping) {
      // Stryker disable next-line CallExpression: once stopping no run starts, so the count is never read again; kept so the invariant holds as written
      this.giveBackSlot(slot);
      this.log(`hook ${name.value} did not start: the daemon is stopping`);
      return HookReport.notStarted();
    }
    if (slot === 'timed-out' || leftMs <= 0) {
      this.giveBackSlot(slot);
      this.log(
        `hook ${name.value} timed out after ${timeoutMs} ms waiting for one of ${this.slots} slots`,
      );
      return HookReport.timedOut(timeoutMs);
    }
    const spawned = this.spawn(command);
    if (spawned === undefined) {
      this.giveBackSlot(slot);
      return HookReport.notStarted();
    }
    const run = new HookRun(command, spawned, this.settings);
    const { report, finished } = run.start(leftMs);
    this.running.set(run, finished);
    void finished.then(() => {
      this.running.delete(run);
      this.giveBackSlot(slot);
    });
    // A gate's sender waits on the report, which comes at the timeout; an audit hook's queue waits
    // until the process group has ended too, so one audit hook never runs twice at once (ADR 0025).
    return 'event' in command ? finished.then(() => report) : report;
  }

  // Ends every hook group still running, and every run waiting for a slot, which spawns nothing,
  // and resolves once each run has ended.
  async endAll(): Promise<void> {
    this.isStopping = true;
    const waiting = this.waiting;
    this.waiting = [];
    for (const stop of waiting) {
      // Stryker disable next-line StringLiteral: a woken run checks isStopping, set above, before its outcome
      stop('stopped');
    }
    for (const run of this.running.keys()) {
      run.kill();
    }
    await Promise.all(this.running.values());
  }

  // A free slot at once, or a wait for one.
  private takeSlot(timeoutMs: number): Promise<Slot> | Slot {
    if (!this.hasFreeSlot()) {
      return this.waitForSlot(timeoutMs);
    }
    this.taken += 1;
    return { slot: 'taken', waitedMs: 0 };
  }

  private hasFreeSlot(): boolean {
    return this.taken < this.slots;
  }

  // The first slot freed after the runs already waiting, or none once the timeout passes or the
  // daemon stops.
  private async waitForSlot(timeoutMs: number): Promise<Slot> {
    const askedAt = this.now();
    const { promise, resolve } = Promise.withResolvers<SlotOutcome>();
    const answer = (outcome: SlotOutcome) => {
      // Stryker disable next-line CallExpression: a late timer resolves a settled promise and filters out a waiter already gone, which changes nothing
      cancel();
      resolve(outcome);
    };
    const cancel = this.timer(() => {
      this.waiting = this.waiting.filter((waiter) => waiter !== answer);
      resolve('timed-out');
    }, timeoutMs);
    this.waiting = [...this.waiting, answer];
    const slot = await promise;
    return { slot, waitedMs: this.now() - askedAt };
  }

  // A taken slot goes to the first run waiting, or back to the free ones.
  private giveBackSlot(slot: SlotOutcome): void {
    if (slot !== 'taken') {
      return;
    }
    const [next, ...rest] = this.waiting;
    if (next === undefined) {
      this.taken -= 1;
      return;
    }
    this.waiting = rest;
    next('taken');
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
