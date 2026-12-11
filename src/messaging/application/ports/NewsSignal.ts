import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// What ended a subscription. Only a raise sends a wait back to the store; the deadline and the
// client's abort end it.
export type SignalEnd = 'raised' | 'deadline' | 'aborted';

// The doorbell of a wait (ADR 0008). It carries no data: a wait it wakes reads the store again, so
// a lost raise costs at most one timeout. Raised after each commit that gives agents news, and for
// an agent whose token is rotated or who is removed, so its waits check the token again.
export interface NewsSignal {
  raise(agents: AgentName[]): void;
  next(agent: AgentName, deadline: Date, abort: AbortSignal): Promise<SignalEnd>;
  isWaiting(agent: AgentName): boolean;
}
