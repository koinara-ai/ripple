import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { pageOf, pageSize } from '@/messaging/domain/services/messagePage';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { InspectedConversationDto } from './InspectedConversationDto';
import { MessageMapper } from './MessageMapper';

// The operator reads any conversation, named by any of its messages, and reading it changes
// nothing (ADRs 0004 and 0029).
export class ShowConversationUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(id: string, cursor?: string): Promise<InspectedConversationDto> {
    const named = MessageId.create(id, 'id');
    const after = Maybe.fromNullable(cursor).map((cursorId) =>
      MessageId.create(cursorId, 'cursor'),
    );
    return this.transaction.run(async () => {
      const found = await this.messageRepository.findById(named);
      if (found.isNone()) {
        throw DomainError.createNotFound('message_unknown', `No message has the id ${id}.`, { id });
      }
      const conversation = found.getOrThrow().conversation();
      await this.checkCursor(conversation, after);
      // One more than a page tells whether another page follows.
      const listed = await this.messageRepository.findConversationMessages(
        conversation,
        after,
        pageSize + 1,
        Maybe.none(),
      );
      const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });
      return {
        conversation: conversation.toPrimitives(),
        messages: page.items.map(MessageMapper.toMessage),
        ...MessageMapper.toNextCursor(page),
      };
    });
  }

  // A page starts after a message of the same conversation, as the previous page ended.
  private async checkCursor(conversation: MessageId, after: Maybe<MessageId>): Promise<void> {
    if (after.isNone()) {
      return;
    }
    const cursor = after.getOrThrow();
    const found = await this.messageRepository.findById(cursor);
    if (found.isNone() || !found.getOrThrow().conversation().equals(conversation)) {
      throw DomainError.createValidation(
        'invalid_argument',
        `cursor must be the next_cursor of an earlier page: ${cursor.value} is not a message of the conversation ${conversation.value}.`,
        { argument: 'cursor' },
      );
    }
  }
}
