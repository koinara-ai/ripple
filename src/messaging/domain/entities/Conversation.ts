import type { AgentName } from '../value-objects/AgentName';
import type { MessageId } from '../value-objects/MessageId';
import type { Message } from './Message';

export class Conversation {
  private constructor(
    private readonly firstMessage: Message,
    private readonly messages: Message[],
  ) {}

  static of(messages: Message[]): Conversation {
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

  openFor(agent: AgentName): number {
    return this.messages.filter((message) => message.isOpenFor(agent)).length;
  }
}
