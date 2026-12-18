import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import { MessageMapper } from './MessageMapper';
import type { WaitingListDto } from './WaitingListDto';

// The operator's one list of what waits on someone: the held messages and the pending questions
// of every agent, oldest first by number, in pages of 100. It changes nothing (ADRs 0006, 0025).
export class ListWaitingUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(_cursor?: string): Promise<WaitingListDto> {
    return this.transaction.run(async () => {
      const listed = await this.messageRepository.findWaiting(Maybe.none(), 100);
      return { messages: listed.map(MessageMapper.toWaitingSummary) };
    });
  }
}
