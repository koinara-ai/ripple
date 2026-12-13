import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import { Id } from '@/shared/domain/Id';

export type RefusalPrimitives = {
  id: string;
  sender: string;
  recipient: string;
  refusedAt: string;
  hook: string;
};

export type RefusalDraft = {
  sender: AgentName;
  recipient: AgentName;
  refusedAt: Date;
  hook: HookName;
};

// The trace a refused send leaves, one per message whose chain refused: the pair, the time and
// the hook, never the body (ADR 0025). `rate` counts it, so a pair that keeps being refused trips
// the loop guard. Agents never see it.
export class Refusal {
  private constructor(
    readonly id: Id,
    private readonly sender: AgentName,
    private readonly recipient: AgentName,
    private readonly refusedAt: Date,
    private readonly hook: HookName,
  ) {}

  static record({ sender, recipient, refusedAt, hook }: RefusalDraft): Refusal {
    return new Refusal(Id.generate(), sender, recipient, refusedAt, hook);
  }

  toPrimitives(): RefusalPrimitives {
    return {
      id: this.id.toPrimitives(),
      sender: this.sender.toPrimitives(),
      recipient: this.recipient.toPrimitives(),
      refusedAt: this.refusedAt.toISOString(),
      hook: this.hook.value,
    };
  }
}
