import type { AuditEventDto } from '@/messaging/application/AuditEventDto';
import type { AuditPoint, Failure } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';

export type FailureVerdict = { hook: HookName; cause: string; onFailure: Failure };

// An audit hook as its queue runs it: a command, with its timeout.
export type AuditHook = { name: HookName; run: readonly string[]; timeoutMs: number };

// One event at its audit point, with the audit hooks whose filters match it, none included.
export type PublishedEvent = { point: AuditPoint; event: AuditEventDto; hooks: AuditHook[] };

// Where the operator learns what happened to messages and what the hooks did (ADR 0025,
// "Delivery"). It takes every event, even one no audit hook matches, since a hold and a refusal are
// logged whatever the hooks, and every failure verdict, whatever its on_failure, since an open
// failure leaves no other trace. Both return at once and never fail the use case.
export interface AuditEvents {
  publish(published: PublishedEvent): void;
  failed(verdict: FailureVerdict): void;
}
