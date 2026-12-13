import { agentNameFormat } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';

// A hook's name follows the agent-name rule of ADR 0001, because it reaches agents in refusals
// and in `held` entries (ADR 0025).
export class HookName {
  private constructor(readonly value: string) {}

  static parse(text: string): Maybe<HookName> {
    return agentNameFormat.test(text) ? Maybe.some(new HookName(text)) : Maybe.none();
  }

  // A stored name was checked when its hook was read.
  static fromPrimitives(value: string): HookName {
    return new HookName(value);
  }

  equals(other: HookName): boolean {
    return this.value === other.value;
  }

  toPrimitives(): string {
    return this.value;
  }
}
