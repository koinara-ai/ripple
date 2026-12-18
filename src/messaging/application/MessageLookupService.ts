import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { DomainError } from '@/shared/domain/DomainError';
import type { Maybe } from '@/shared/domain/Maybe';

// Finds a message an agent names. An agent may touch only the messages it sent or received and
// sees, so not one held or rejected for it, and one it may not touch reads the same as one that
// does not exist (ADRs 0004, 0006 and 0025).
export class MessageLookupService {
  constructor(private readonly messageRepository: MessageRepository) {}

  async findSentOrReceivedBy(agent: AgentName, id: MessageId): Promise<Message> {
    const found = await this.messageRepository.findById(id);
    if (found.isNone() || !found.getOrThrow().isVisibleTo(agent)) {
      throw DomainError.createNotFound(
        'message_unknown',
        `${id.value} is not a message you sent or received.`,
        { id: id.value },
      );
    }
    return found.getOrThrow();
  }

  // A page of the operator's starts after a stored message: the last of the previous page, in
  // whatever state it is now.
  async checkStoredCursor(after: Maybe<MessageId>): Promise<void> {
    if (after.isNone()) {
      return;
    }
    const cursor = after.getOrThrow();
    if ((await this.messageRepository.findById(cursor)).isNone()) {
      throw DomainError.createValidation(
        'invalid_argument',
        `cursor must be the next_cursor of an earlier page: no message has the id ${cursor.value}.`,
        { argument: 'cursor' },
      );
    }
  }

  // A page starts after a message the agent sent or received, as the previous page ended.
  async checkCursor(agent: AgentName, after: Maybe<MessageId>): Promise<void> {
    if (after.isNone()) {
      return;
    }
    const cursor = after.getOrThrow();
    const message = await this.messageRepository.findById(cursor);
    if (message.isNone() || !message.getOrThrow().isVisibleTo(agent)) {
      throw DomainError.createValidation(
        'invalid_argument',
        `cursor must be the next_cursor of an earlier page: ${cursor.value} is not a message ${agent.value} sent or received.`,
        { argument: 'cursor' },
      );
    }
  }
}
