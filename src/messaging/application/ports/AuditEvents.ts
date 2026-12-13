import type { Failure } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';

export type FailureVerdict = { hook: HookName; cause: string; onFailure: Failure };

// Where the operator learns what the hooks did (ADR 0025, "Delivery"). It takes every failure
// verdict, whatever its on_failure, since an open failure leaves no other trace. It returns at once
// and never fails the use case.
export interface AuditEvents {
  failed(verdict: FailureVerdict): void;
}
