import { Conversation } from '@/messaging/domain/entities/Conversation';
import { Message, type MessagePrimitives } from '@/messaging/domain/entities/Message';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { Maybe } from '@/shared/domain/Maybe';

// Messages are never deleted in this version (ADR 0004). Every list follows commit order: the order
// in which messages were first saved, which one transaction at a time makes a total order (ADR 0012).
// Conversations and search matches come newest first, the rest oldest first.
export interface MessageRepository {
  save(message: Message): Promise<void>;
  findById(id: MessageId): Promise<Maybe<Message>>;
  // A sender has at most one message per idempotency key (ADR 0005).
  findBySenderAndKey(sender: AgentName, key: IdempotencyKey): Promise<Maybe<Message>>;
  // The later messages of one send to several agents, by the first message of that send (ADR 0026).
  findSentWith(first: MessageId): Promise<Message[]>;
  findOpenMessages(
    recipient: AgentName,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]>;
  countOpenMessages(recipient: AgentName): Promise<number>;
  findUnreadMessages(recipient: AgentName, limit: number): Promise<Message[]>;
  countUnreadMessages(recipient: AgentName): Promise<number>;
  // Every message the daemon holds, between any agents, for the operator (ADR 0029).
  findMessages(after: Maybe<MessageId>, limit: number): Promise<Message[]>;
  findLatestMessages(limit: number): Promise<Message[]>;
  findConversationMessages(
    conversation: MessageId,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]>;
  findConversations(
    agent: AgentName,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Conversation[]>;
  // The messages a search matches, newest first, committed before a given message, at most the
  // given number; none before a message never stored. Every implementation applies the search's
  // own rule (ADR 0027).
  findMatchingMessages(
    search: MessageSearch,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]>;
  // Every pending question the agent asked or was asked (ADR 0006).
  findPendingQuestions(agent: AgentName): Promise<Message[]>;
  // Every abandoned question whose abandonment is news for the agent: it did not cause it and was
  // not told of it yet (ADR 0008).
  findUntoldAbandonments(agent: AgentName): Promise<Message[]>;
  // The messages between two agents, both ways and in any state, sent at or after a time: what
  // `rate` counts, beside the refusal records (ADR 0025).
  countMessagesBetween(one: AgentName, other: AgentName, since: Date): Promise<number>;
}

// The reference implementation. It stores snapshots in commit order, so a change counts only once
// saved, and saving a message again keeps its place.
export class InMemoryMessageRepository implements MessageRepository {
  // Stryker disable next-line ArrayDeclaration: tsc rejects it
  private messages: MessagePrimitives[] = [];

  async save(message: Message): Promise<void> {
    const saved = message.toPrimitives();
    const isStored = this.messages.some((stored) => stored.id === saved.id);
    this.messages = isStored
      ? this.messages.map((stored) => (stored.id === saved.id ? saved : stored))
      : [...this.messages, saved];
  }

  async findById(id: MessageId): Promise<Maybe<Message>> {
    return Maybe.fromNullable(this.messages.find((stored) => stored.id === id.value)).map(
      Message.fromPrimitives,
    );
  }

  async findBySenderAndKey(sender: AgentName, key: IdempotencyKey): Promise<Maybe<Message>> {
    const found = this.messages.find(
      (stored) => stored.sender === sender.value && stored.idempotencyKey === key.value,
    );
    return Maybe.fromNullable(found).map(Message.fromPrimitives);
  }

  async findSentWith(first: MessageId): Promise<Message[]> {
    return this.messages
      .filter((stored) => stored.sentWith === first.value)
      .map(Message.fromPrimitives);
  }

  async findOpenMessages(
    recipient: AgentName,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.openMessagesOf(recipient, this.messages.slice(this.positionAfter(after)))
      .slice(0, limit)
      .map(Message.fromPrimitives);
  }

  async countOpenMessages(recipient: AgentName): Promise<number> {
    return this.openMessagesOf(recipient, this.messages).length;
  }

  async findUnreadMessages(recipient: AgentName, limit: number): Promise<Message[]> {
    return this.unreadMessagesOf(recipient).slice(0, limit).map(Message.fromPrimitives);
  }

  async countUnreadMessages(recipient: AgentName): Promise<number> {
    return this.unreadMessagesOf(recipient).length;
  }

  async findMessages(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.messages
      .slice(this.positionAfter(after))
      .slice(0, limit)
      .map(Message.fromPrimitives);
  }

  async findLatestMessages(limit: number): Promise<Message[]> {
    return this.messages
      .slice(Math.max(0, this.messages.length - limit))
      .map(Message.fromPrimitives);
  }

  async findConversationMessages(
    conversation: MessageId,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.messages
      .slice(this.positionAfter(after))
      .filter((stored) => stored.conversation === conversation.value)
      .slice(0, limit)
      .map(Message.fromPrimitives);
  }

  async findConversations(
    agent: AgentName,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Conversation[]> {
    const end = this.positionBefore(before);
    const conversations = new Set(
      this.messages
        .filter((stored) => stored.sender === agent.value || stored.recipient === agent.value)
        .map((stored) => stored.conversation),
    );
    return [...conversations]
      .map((conversation) => ({ conversation, latest: this.latestPositionIn(conversation) }))
      .filter(({ latest }) => latest < end)
      .toSorted((one, other) => other.latest - one.latest)
      .slice(0, limit)
      .map(({ conversation }) => Conversation.create(this.messagesIn(conversation)));
  }

  async findMatchingMessages(
    search: MessageSearch,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.messages
      .slice(0, this.positionBefore(before))
      .map(Message.fromPrimitives)
      .filter((message) => search.matches(message))
      .toReversed()
      .slice(0, limit);
  }

  async findPendingQuestions(agent: AgentName): Promise<Message[]> {
    return this.messages
      .filter(
        (stored) =>
          stored.question?.state === 'pending' &&
          (stored.sender === agent.value || stored.recipient === agent.value),
      )
      .map(Message.fromPrimitives);
  }

  async findUntoldAbandonments(agent: AgentName): Promise<Message[]> {
    return this.messages
      .map(Message.fromPrimitives)
      .filter((message) => message.isUntoldAbandonmentFor(agent));
  }

  async countMessagesBetween(one: AgentName, other: AgentName, since: Date): Promise<number> {
    const isBetween = (sender: string, recipient: string) =>
      (sender === one.value && recipient === other.value) ||
      (sender === other.value && recipient === one.value);
    return this.messages.filter(
      ({ sender, recipient, sentAt }) => isBetween(sender, recipient) && new Date(sentAt) >= since,
    ).length;
  }

  private unreadMessagesOf(recipient: AgentName): MessagePrimitives[] {
    return this.messages.filter(
      (stored) => stored.recipient === recipient.value && stored.state === 'unread',
    );
  }

  private openMessagesOf(recipient: AgentName, messages: MessagePrimitives[]): MessagePrimitives[] {
    return messages.filter(
      (stored) => stored.recipient === recipient.value && stored.state !== 'acknowledged',
    );
  }

  private messagesIn(conversation: string): Message[] {
    return this.messages
      .filter((stored) => stored.conversation === conversation)
      .map(Message.fromPrimitives);
  }

  private latestPositionIn(conversation: string): number {
    return this.messages.findLastIndex((stored) => stored.conversation === conversation);
  }

  // Nothing comes before a message never stored (the contract above).
  private positionBefore(before: Maybe<MessageId>): number {
    return before.fold(
      () => this.messages.length,
      (id) => Math.max(this.positionOf(id), 0),
    );
  }

  private positionAfter(after: Maybe<MessageId>): number {
    return after.fold(
      // Stryker disable next-line ArrowFunction: tsc rejects it
      () => 0,
      (id) => this.positionOf(id) + 1,
    );
  }

  // An unknown message is at -1, before every stored one.
  private positionOf(id: MessageId): number {
    return this.messages.findIndex((stored) => stored.id === id.value);
  }
}
