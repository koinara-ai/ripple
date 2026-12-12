import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { pageOf, pageSize } from '@/messaging/domain/services/messagePage';
import { LatestCount } from '@/messaging/domain/value-objects/LatestCount';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { MessageListDto } from './MessageListDto';
import { MessageMapper } from './MessageMapper';

// The operator's view of every message the daemon holds, between any agents, removed ones
// included. It changes nothing (ADRs 0004 and 0029).
export class ListMessagesUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(cursor?: string, last?: number): Promise<MessageListDto> {
    if (last !== undefined && cursor !== undefined) {
      throw DomainError.createValidation('invalid_argument', 'last cannot be given with cursor.', {
        argument: 'last',
      });
    }
    if (last !== undefined) {
      return this.listLatest(LatestCount.create(last));
    }
    return this.listPage(Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor')));
  }

  private listPage(after: Maybe<MessageId>): Promise<MessageListDto> {
    return this.transaction.run(async () => {
      await this.checkCursor(after);
      // One more than a page tells whether another page follows.
      const listed = await this.messageRepository.findMessages(after, pageSize + 1);
      const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });
      return {
        messages: page.items.map(MessageMapper.toMessage),
        ...MessageMapper.toNextCursor(page),
      };
    });
  }

  // A page starts after a message the daemon holds, as the previous page ended.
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

  private listLatest(count: LatestCount): Promise<MessageListDto> {
    return this.transaction.run(async () => {
      const latest = await this.messageRepository.findLatestMessages(count.toPrimitives());
      return { messages: latest.map(MessageMapper.toMessage) };
    });
  }
}
