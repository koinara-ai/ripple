import type { AuditEvents, FailureVerdict } from '@/messaging/application/ports/AuditEvents';
import { Reason } from '@/messaging/domain/value-objects/Reason';

// The operator's log of what the hooks did (ADR 0025): one line for each failure verdict, its
// cause cleaned, as every text a hook may have chosen. A log that throws never reaches the use
// case.
export class QueuedAuditEvents implements AuditEvents {
  constructor(private readonly log: (line: string) => void = console.error) {}

  failed({ hook, cause, onFailure }: FailureVerdict): void {
    try {
      this.log(
        `hook ${hook.value} failed (on_failure = ${onFailure}): ${Reason.cleaned(cause, 500)}`,
      );
    } catch {
      // The log is best effort: a broken one must not refuse or hold a message.
    }
  }
}
