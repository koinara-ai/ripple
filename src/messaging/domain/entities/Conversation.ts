import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Message } from './Message';

// A first message and every reply that descends from it, in commit order (ADR 0006). It is named
// after its first message.
export class Conversation {
  private constructor(
    private readonly firstMessage: Message,
    private readonly messages: Message[],
  ) {}

  static create(messages: Message[]): Conversation {
    const [firstMessage] = messages;
    if (firstMessage === undefined) {
      throw new Error('A conversation holds at least its first message');
    }
    return new Conversation(firstMessage, messages);
  }

  id(): MessageId {
    return this.firstMessage.id;
  }

  first(): Message {
    return this.firstMessage;
  }

  latest(): Message {
    return this.messages.at(-1) ?? this.firstMessage;
  }

  // Its messages always pass between the same two agents (ADR 0006).
  otherAgentThan(agent: AgentName): AgentName {
    return this.firstMessage.otherAgentThan(agent);
  }

  count(): number {
    return this.messages.length;
  }

  countOpenFor(agent: AgentName): number {
    return this.messages.filter((message) => message.isOpenFor(agent)).length;
  }

  // Ripple tracks no assignments: a result in the conversation is how an agent tells that the work
  // it handed out was reported on (ADR 0014).
  hasResult(): boolean {
    return this.messages.some((message) => message.isResult());
  }
}
