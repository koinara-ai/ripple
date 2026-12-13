import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { agentNameFormat } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';

// The agents a hook's `from` or `to` names (ADR 0025): one agent name, or, with a trailing `*`,
// every name that starts with the part before it, which is a prefix of a valid name and may end
// with `-`. A bare `*` names every agent.
export class AgentPattern {
  private constructor(
    private readonly start: string,
    private readonly isPrefix: boolean,
  ) {}

  static parse(text: string): Maybe<AgentPattern> {
    if (!text.endsWith('*')) {
      return agentNameFormat.test(text) ? Maybe.some(new AgentPattern(text, false)) : Maybe.none();
    }
    const start = text.slice(0, -1);
    // A bare `*` starts every name: '' followed by a letter is one.
    const startsSomeName = agentNameFormat.test(start) || agentNameFormat.test(`${start}a`);
    return startsSomeName ? Maybe.some(new AgentPattern(start, true)) : Maybe.none();
  }

  matches(agent: AgentName): boolean {
    return this.isPrefix ? agent.value.startsWith(this.start) : agent.value === this.start;
  }

  toPrimitives(): string {
    return this.isPrefix ? `${this.start}*` : this.start;
  }
}
