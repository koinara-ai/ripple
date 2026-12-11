import { Maybe } from '../../../shared/domain/Maybe';
import { Message, type MessagePrimitives } from '../entities/Message';
import type { MessageId } from '../value-objects/MessageId';

// Messages are never deleted in this version (ADR 0004). Every list is in commit order: the order
// in which messages were first saved, which one transaction at a time makes a total order (ADR 0012).
export interface MessageRepository {
  save(message: Message): Promise<void>;
  findById(id: MessageId): Promise<Maybe<Message>>;
}

// The reference implementation. It stores snapshots in commit order, so a change counts only once
// saved, and saving a message again keeps its place.
export class InMemoryMessageRepository implements MessageRepository {
  private messages: MessagePrimitives[] = [];

  async save(message: Message): Promise<void> {
    this.messages = [...this.messages, message.toPrimitives()];
  }

  async findById(id: MessageId): Promise<Maybe<Message>> {
    return Maybe.fromNullable(this.messages.find((stored) => stored.id === id.value)).map(
      Message.fromPrimitives,
    );
  }
}
