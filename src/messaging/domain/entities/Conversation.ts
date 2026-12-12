import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Message } from './Message';

// What a conversation's listing needs of its messages. Its messages always pass between the same
// two agents (ADR 0006), so the open ones are counted for each of the two.
type ConversationSummary = {
  first: Message;
  latest: Message;
  count: number;
  openForFirstRecipient: number;
  openForFirstSender: number;
  hasResult: boolean;
};

// A first message and every reply that descends from it, in commit order (ADR 0006). It is named
// after its first message.
export class Conversation {
  private constructor(private readonly summary: ConversationSummary) {}

  static create(messages: Message[]): Conversation {
    const [first] = messages;
    if (first === undefined) {
      throw new Error('A conversation holds at least its first message');
    }
    const openFor = (agent: AgentName) =>
      messages.filter((message) => message.isOpenFor(agent)).length;
    return new Conversation({
      first,
      latest: messages.at(-1) ?? first,
      count: messages.length,
      openForFirstRecipient: openFor(first.recipient()),
      openForFirstSender: openFor(first.otherAgentThan(first.recipient())),
      // Ripple tracks no assignments: a result in the conversation is how an agent tells that the
      // work it handed out was reported on (ADR 0014).
      hasResult: messages.some((message) => message.isResult()),
    });
  }

  // A store that counts in its own queries need not load every message.
  static summarize(summary: ConversationSummary): Conversation {
    return new Conversation(summary);
  }

  id(): MessageId {
    return this.summary.first.id;
  }

  first(): Message {
    return this.summary.first;
  }

  latest(): Message {
    return this.summary.latest;
  }

  otherAgentThan(agent: AgentName): AgentName {
    return this.summary.first.otherAgentThan(agent);
  }

  count(): number {
    return this.summary.count;
  }

  countOpenFor(agent: AgentName): number {
    const { first, openForFirstRecipient, openForFirstSender } = this.summary;
    if (agent.equals(first.recipient())) {
      return openForFirstRecipient;
    }
    return first.isSentBy(agent) ? openForFirstSender : 0;
  }

  hasResult(): boolean {
    return this.summary.hasResult;
  }
}
