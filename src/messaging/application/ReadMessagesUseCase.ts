import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { batchLimit } from '../domain/services/unreadBatch';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageMapper } from './MessageMapper';
import type { ReadResultDto } from './ReadResultDto';

export class ReadMessagesUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(reader: string): Promise<ReadResultDto> {
    const readerName = AgentName.create(reader);
    return this.transaction.run(async () => {
      const unread = await this.messageRepository.findUnreadMessages(readerName, batchLimit);
      const readAt = this.clock.now();
      for (const message of unread) {
        message.readBy(readerName, readAt);
        await this.messageRepository.save(message);
      }
      return {
        messages: unread.map(MessageMapper.toMessage),
        unread_left: await this.messageRepository.countUnreadMessages(readerName),
      };
    });
  }
}
