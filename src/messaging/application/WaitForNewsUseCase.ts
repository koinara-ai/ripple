import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { batchLimit } from '../domain/services/unreadBatch';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageMapper } from './MessageMapper';
import type { NewsDto } from './NewsDto';
import type { WaitForNewsRequest } from './WaitForNewsRequest';

export class WaitForNewsUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(request: WaitForNewsRequest): Promise<NewsDto> {
    const waiter = AgentName.create(request.waiter);
    return this.transaction.run(async () => {
      const abandoned = await this.messageRepository.findUntoldAbandonments(waiter);
      const unread = await this.messageRepository.findUnreadMessages(waiter, batchLimit);
      const now = this.clock.now();
      for (const message of unread) {
        message.readBy(waiter, now);
        await this.messageRepository.save(message);
      }
      for (const question of abandoned) {
        question.tellAbandonmentTo(waiter, now);
        await this.messageRepository.save(question);
      }
      return {
        messages: unread.map(MessageMapper.toMessage),
        abandoned: abandoned.map(MessageMapper.toSummary),
        unread_left: await this.messageRepository.countUnreadMessages(waiter),
      };
    });
  }
}
