import type { Refusal, RefusalPrimitives } from '@/messaging/domain/entities/Refusal';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// Refusal records are written in the run that would have stored the refused messages, and never
// deleted (ADRs 0004 and 0025).
export interface RefusalRepository {
  save(refusal: Refusal): Promise<void>;
  // The records between two agents, both ways, refused at or after a time: what `rate` counts.
  countBetween(one: AgentName, other: AgentName, since: Date): Promise<number>;
}

// The reference implementation, which stores snapshots.
export class InMemoryRefusalRepository implements RefusalRepository {
  // Stryker disable next-line ArrayDeclaration: tsc rejects it
  private refusals: RefusalPrimitives[] = [];

  async save(refusal: Refusal): Promise<void> {
    this.refusals = [...this.refusals, refusal.toPrimitives()];
  }

  async countBetween(one: AgentName, other: AgentName, since: Date): Promise<number> {
    const isBetween = (sender: string, recipient: string) =>
      (sender === one.value && recipient === other.value) ||
      (sender === other.value && recipient === one.value);
    return this.refusals.filter(
      ({ sender, recipient, refusedAt }) =>
        isBetween(sender, recipient) && new Date(refusedAt) >= since,
    ).length;
  }
}
