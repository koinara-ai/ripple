import { Maybe } from '../../../shared/domain/Maybe';
import { Message, type MessagePrimitives } from '../entities/Message';
import type { AgentName } from '../value-objects/AgentName';
import type { MessageId } from '../value-objects/MessageId';

// Messages are never deleted in this version (ADR 0004). Every list is in commit order: the order
// in which messages were first saved, which one transaction at a time makes a total order (ADR 0012).
export interface MessageRepository {
  save(message: Message): Promise<void>;
  findById(id: MessageId): Promise<Maybe<Message>>;
  findOpenMessages(
    recipient: AgentName,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]>;
}

// The reference implementation. It stores snapshots in commit order, so a change counts only once
// saved, and saving a message again keeps its place.
export class InMemoryMessageRepository implements MessageRepository {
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

  async findOpenMessages(
    recipient: AgentName,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.messages
      .slice(this.positionAfter(after))
      .filter((stored) => stored.recipient === recipient.value && stored.state !== 'acknowledged')
      .slice(0, limit)
      .map(Message.fromPrimitives);
  }

  private positionAfter(after: Maybe<MessageId>): number {
    return after.fold(
      () => 0,
      (id) => this.messages.findIndex((stored) => stored.id === id.value) + 1,
    );
  }
}
