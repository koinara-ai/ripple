import type { Subprocess } from 'bun';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import type { HookEnding } from '@/messaging/domain/value-objects/HookReport';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { Reason } from '@/messaging/domain/value-objects/Reason';

export type Piped = Subprocess<Blob, 'pipe', 'pipe'>;

// Starts a task after some milliseconds and gives what cancels it.
export type Timer = (task: () => void, milliseconds: number) => () => void;

export const realTimer: Timer = (task, milliseconds) => {
  const handle = setTimeout(task, milliseconds);
  // Stryker disable next-line ArrowFunction: the tests' own timer pins that a run cancels its timeout; clearing it is the platform's
  return () => clearTimeout(handle);
};

export type Reader = {
  read(): Promise<{ done: true } | { done: false; value: Uint8Array }>;
  cancel(): Promise<void>;
};

type Read = { bytes: Uint8Array; size: number };

const stdoutCap = 131_072;
const stderrKept = 8_192;
const lineLimit = 500;
const lineBreak = /\r\n|[\n\r\u2028\u2029]/;

// One run of one hook, from its spawn to its report (ADR 0025). The first of three ends it: the
// timeout, a passed stdout cap, or the exit with both outputs read to their end, so a timeout or
// a passed cap names its own cause whatever then ends the process. The hook leads a process group
// of its own: every way a run ends signals the whole group, so a child of the hook dies with it.
// Every line it logs goes through a log that cannot throw into the run, and holds no text the hook
// chose but its cleaned deliver stderr.
export class HookRun {
  private readonly name: string;
  private readonly stdout: Reader;
  private readonly stderr: Reader;
  private settled: ((report: HookReport) => void) | undefined;
  private cancelTimeout: () => void = () => {};
  private isStoppedByAdapter = false;
  private isGroupGone = false;
  private readonly timer: Timer;

  constructor(
    private readonly command: CommandHookRun,
    private readonly spawned: Piped,
    private readonly settings: { graceMs: number; log: (line: string) => void; timer?: Timer },
  ) {
    this.name = command.hook.name.value;
    this.timer = settings.timer ?? realTimer;
    this.stdout = spawned.stdout.getReader();
    this.stderr = spawned.stderr.getReader();
  }

  // The report, as soon as the run has one, and when the run has ended, its outputs read and its
  // group signalled for the last time. The run times out once `leftMs` pass: what is left of the
  // hook's timeout after it waited for a slot.
  start(leftMs: number): {
    report: Promise<HookReport>;
    finished: Promise<void>;
  } {
    const report = new Promise<HookReport>((resolve) => {
      this.settled = resolve;
    });
    const { timeoutMs } = this.command.hook;
    this.cancelTimeout = this.timer(() => {
      this.end(HookReport.timedOut(timeoutMs), `timed out after ${timeoutMs} ms`);
    }, leftMs);
    const stdoutRead = readKept(this.stdout, stdoutCap, (size) => {
      if (size > stdoutCap) {
        this.end(HookReport.passedCap(), 'printed more than 128 KiB, so it was stopped');
      }
    });
    const stderrRead = readKept(this.stderr, stderrKept, () => {});
    const finished = Promise.all([stdoutRead, stderrRead, this.spawned.exited])
      .then(([out, err]) => {
        const ending = this.ending();
        this.settle(HookReport.ended({ ending, stdout: out.bytes, stderr: decode(err.bytes) }));
        this.logStderr(err);
        this.logSignal(ending);
        // Whatever the hook left running in its group ends with it; then the group is gone, and its
        // id may be another's, so no signal goes to it again.
        this.signalGroup('SIGKILL');
        // Stryker disable next-line BooleanLiteral: only a reused group id, which no test can arrange, tells it apart
        this.isGroupGone = true;
      })
      .catch(this.settleClosed);
    return { report, finished };
  }

  // The reads and the exit never reject; a defect would still settle the run closed.
  // Stryker disable next-line all: no test can make them reject
  private readonly settleClosed = () => this.settle(HookReport.notStarted());

  // At the daemon's stop: the whole group, at once, and its pipes read no more, so a child that
  // left the group cannot hold the run open.
  kill(): void {
    // Stryker disable next-line ConditionalExpression: only a hook that ended on its own between its exit and its last read tells it apart, which no test can order
    if (this.isHookAlive()) {
      this.isStoppedByAdapter = true;
    }
    this.signalGroup('SIGKILL');
    this.stopReading();
  }

  // A timeout or a passed cap: reported at once, then stdout is read no more, so neither can
  // happen again, and the group is stopped: SIGTERM, then SIGKILL after the grace. Stderr stays
  // open until then: on Linux, a shell that writes to a closed stderr dies of SIGPIPE before its
  // SIGTERM trap runs (measured with dash and Bun 1.4.5).
  private end(report: HookReport, why: string): void {
    this.settle(report);
    this.isStoppedByAdapter = true;
    this.stdout.cancel().catch(() => {});
    this.signalGroup('SIGTERM');
    this.log(`hook ${this.name} ${why}`);
    this.timer(() => this.killAfterGrace(), this.settings.graceMs);
  }

  private killAfterGrace(): void {
    const isHookAlive = this.isHookAlive();
    this.signalGroup('SIGKILL');
    if (isHookAlive) {
      this.log(
        `hook ${this.name} did not end within ${this.settings.graceMs} ms of SIGTERM, so it was killed with SIGKILL`,
      );
    }
    // A child that left the group may hold the pipes: read them no more, so the run ends.
    this.stopReading();
  }

  private stopReading(): void {
    this.stdout.cancel().catch(() => {});
    this.stderr.cancel().catch(() => {});
  }

  private isHookAlive(): boolean {
    return this.spawned.exitCode === null && this.spawned.signalCode === null;
  }

  private settle(report: HookReport): void {
    const settled = this.settled;
    this.settled = undefined;
    this.cancelTimeout();
    settled?.(report);
  }

  // Signal 0 first: a group already gone is never signalled, since its id may be reused.
  private signalGroup(signal: 'SIGTERM' | 'SIGKILL'): void {
    // Stryker disable next-line BlockStatement,ConditionalExpression: past it the probe would refuse a gone group too; only a reused group id, which no test can arrange, tells them apart
    if (this.isGroupGone) {
      return;
    }
    try {
      process.kill(-this.spawned.pid, 0);
    } catch {
      // Stryker disable next-line BooleanLiteral: a later probe refuses the gone group again; only a reused id tells it apart
      this.isGroupGone = true;
      return;
    }
    try {
      process.kill(-this.spawned.pid, signal);
    } catch {
      // The group ended between the two calls.
    }
  }

  // An exit status only when the process reports one, so an ending it cannot name never allows.
  private ending(): HookEnding {
    const { exitCode, signalCode } = this.spawned;
    return exitCode === null ? { signal: String(signalCode) } : { status: exitCode };
  }

  // A signal the adapter sent itself is no news: the timeout or the cap is already logged.
  private logSignal(ending: HookEnding): void {
    if ('signal' in ending && !this.isStoppedByAdapter) {
      this.log(`hook ${this.name} was stopped by ${ending.signal}`);
    }
  }

  // A send hook's stderr may echo what it redacted, so only its size is logged; every other
  // hook's lines are logged cleaned and cut, each with the hook's name.
  private logStderr({ bytes, size }: Read): void {
    if (size === 0) {
      return;
    }
    if (this.command.hook.point === 'send') {
      this.log(`hook ${this.name} wrote ${size} bytes to stderr`);
      return;
    }
    const lines = decode(bytes)
      .split(lineBreak)
      .filter((line) => line.trim() !== '');
    for (const line of lines) {
      this.log(`hook ${this.name}: ${Reason.cleaned(line, lineLimit)}`);
    }
  }

  private log(line: string): void {
    try {
      this.settings.log(line);
    } catch {
      // The log is best effort: a broken one must not change how a hook is judged.
    }
  }
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// Reads a stream to its end or its cancel, counting every byte and copying the first `keep` into a
// buffer of that size, so no chunk the hook wrote outlives its read, whatever it floods.
export const readKept = async (
  reader: Reader,
  keep: number,
  onSize: (size: number) => void,
): Promise<Read> => {
  const kept = new Uint8Array(keep);
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) {
      return { bytes: kept.slice(0, Math.min(size, keep)), size };
    }
    // Stryker disable next-line EqualityOperator: at size === keep the copy is empty
    if (size < keep) {
      kept.set(chunk.value.subarray(0, keep - size), size);
    }
    size += chunk.value.byteLength;
    onSize(size);
  }
};
