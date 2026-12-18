import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { pageOf, pageSize } from '@/messaging/domain/services/messagePage';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { WaitingListDto } from './WaitingListDto';

// The operator's one list of what waits on someone: the held messages and the pending questions
// of every agent, oldest first by number, in pages of 100. It changes nothing (ADRs 0006, 0025).
export class ListWaitingUseCase {
  constructor(
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(cursor?: string): Promise<WaitingListDto> {
    const after = Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor'));
    return this.transaction.run(async () => {
      await this.messageLookup.checkStoredCursor(after);
      // One more than a page tells whether another page follows.
      const listed = await this.messageRepository.findWaiting(after, pageSize + 1);
      const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });
      return {
        messages: page.items.map(MessageMapper.toWaitingSummary),
        ...MessageMapper.toNextCursor(page),
      };
    });
  }
}
