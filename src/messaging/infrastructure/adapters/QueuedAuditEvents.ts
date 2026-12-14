import type { AuditEventDto } from '@/messaging/application/AuditEventDto';
import type {
  AuditEvents,
  AuditHook,
  FailureVerdict,
  PublishedEvent,
} from '@/messaging/application/ports/AuditEvents';
import type { CommandHooks } from '@/messaging/application/ports/CommandHooks';
import { auditFailureOf } from '@/messaging/domain/services/hookVerdict';
import type { AuditPoint } from '@/messaging/domain/value-objects/Hook';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';

type Job = { hook: AuditHook; point: AuditPoint; event: AuditEventDto };

type Queue = { waiting: Job[]; isRunning: boolean };

// The events an audit hook may have waiting besides the one it runs (ADR 0025, "Delivery").
const waitingLimit = 1_000;

const reasonLimit = 500;

// The operator's log of what the hooks did, and the queues of the audit hooks (ADR 0025): one
// line for each hold, each refusal by a hook and each failure verdict, whatever hooks are declared;
// each audit hook gets its events in publication order, one run at a time, on a queue of its own,
// so a slow hook delays no other. Delivery is best effort and at most once: a full queue drops the
// event, and a failed run is logged, never retried. Nothing here throws into the use case or
// leaves a rejection unhandled: a hook-chosen text reaches the log cleaned, as every line starting
// `hook <name>`.
export class QueuedAuditEvents implements AuditEvents {
  private readonly queues = new Map<string, Queue>();
  private isStopped = false;

  constructor(
    private readonly commandHooks: CommandHooks,
    private readonly log: (line: string) => void = logLine,
  ) {}

  publish({ point, event, hooks }: PublishedEvent): void {
    if (point === 'held' || point === 'refused') {
      // Stryker disable next-line StringLiteral: a held or refused event always has its reason
      const reason = Reason.cleaned(event.reason ?? '', reasonLimit);
      this.write(
        `hook ${event.hook} ${point} ${event.id} from ${event.from} to ${event.to}: ${reason}`,
      );
    }
    for (const hook of hooks) {
      if (this.isStopped) {
        this.write(
          `hook ${hook.name.value} dropped the ${point} event of ${event.id}: the daemon is stopping`,
        );
      } else {
        this.enqueue({ hook, point, event });
      }
    }
  }

  failed({ hook, cause, onFailure }: FailureVerdict): void {
    this.write(
      `hook ${hook.value} failed (on_failure = ${onFailure}): ${Reason.cleaned(cause, reasonLimit)}`,
    );
  }

  // At the daemon's stop, before the command hooks end: no run starts again, and each queue drops
  // what waits with one line, so a stop with full queues does not log one failure per event.
  stop(): void {
    this.isStopped = true;
    for (const [name, queue] of this.queues) {
      if (queue.waiting.length > 0) {
        this.write(
          `hook ${name} dropped ${queue.waiting.length} waiting events: the daemon is stopping`,
        );
      }
    }
  }

  private enqueue(job: Job): void {
    const name = job.hook.name.value;
    const queue = this.queues.get(name) ?? { waiting: [], isRunning: false };
    this.queues.set(name, queue);
    if (queue.waiting.length >= waitingLimit) {
      this.write(
        `hook ${name} dropped the ${job.point} event of ${job.event.id}: ${waitingLimit} events wait for it already`,
      );
      return;
    }
    queue.waiting = [...queue.waiting, job];
    if (!queue.isRunning) {
      void this.drain(queue);
    }
  }

  // One run at a time, until the queue is empty or the daemon stops.
  private async drain(queue: Queue): Promise<void> {
    queue.isRunning = true;
    while (!this.isStopped) {
      const [next, ...rest] = queue.waiting;
      if (next === undefined) {
        break;
      }
      queue.waiting = rest;
      await this.runOne(next);
    }
    queue.isRunning = false;
  }

  // A hook succeeds when it exits 0, whatever it prints (ADR 0025). A run that rejects or throws,
  // despite the port's contract, is a hook that could not start.
  private async runOne(job: Job): Promise<void> {
    const { hook, point, event } = job;
    const cause = auditFailureOf(await this.reportOf(job));
    cause.fold(
      () => {},
      (why) =>
        this.write(
          `hook ${hook.name.value} failed on the ${point} event of ${event.id}: ${Reason.cleaned(why, reasonLimit)}`,
        ),
    );
  }

  private async reportOf({ hook, point, event }: Job): Promise<HookReport> {
    try {
      return await this.commandHooks.run({ hook: { ...hook, point }, event });
    } catch {
      return HookReport.notStarted();
    }
  }

  private write(line: string): void {
    try {
      this.log(line);
    } catch {
      // The log is best effort: a broken one must not refuse, hold or stop anything.
    }
  }
}
