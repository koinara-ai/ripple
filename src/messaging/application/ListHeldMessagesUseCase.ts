import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { pageOf } from '@/messaging/domain/services/messagePage';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { HoldListDto } from './HoldListDto';
import { MessageMapper } from './MessageMapper';

const pageSize = 100;

// The operator's list of held messages, oldest first by number, in pages of 100. It changes
// nothing (ADR 0025).
export class ListHeldMessagesUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(cursor?: string): Promise<HoldListDto> {
    const after = Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor'));
    return this.transaction.run(async () => {
      await this.checkCursor(after);
      // One more than a page tells whether another page follows.
      const listed = await this.messageRepository.findHeld(after, pageSize + 1);
      const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });
      return {
        messages: page.items.map(MessageMapper.toHoldSummary),
        ...MessageMapper.toNextCursor(page),
      };
    });
  }

  // A page starts after a stored message: the last of the previous page, held or decided since.
  private async checkCursor(after: Maybe<MessageId>): Promise<void> {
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
}
