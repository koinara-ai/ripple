import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import type { Message } from '../domain/entities/Message';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { batchLimit, resultLimit, takeBatch } from '../domain/services/unreadBatch';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageMapper } from './MessageMapper';
import type { ReadResultDto } from './ReadResultDto';

// The budget is measured on the result's text, its compact JSON (ADR 0017). The fields beside the
// messages get the most room they can ever take, so the whole result stays within the limit.
const roomForMessages = (): number => {
  const largestFrame = {
    messages: [],
    unread_left: Number.MAX_SAFE_INTEGER,
    not_returned: Array.from({ length: batchLimit }, () => `msg_${'0'.repeat(20)}`),
  };
  return resultLimit - JSON.stringify(largestFrame).length;
};

// A message takes its JSON and the comma that separates it from the next.
const sizeInResult = (message: Message): number =>
  JSON.stringify(MessageMapper.toMessage(message)).length + 1;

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
      const { taken } = takeBatch(unread, roomForMessages(), sizeInResult);
      const readAt = this.clock.now();
      for (const message of taken) {
        message.readBy(readerName, readAt);
        await this.messageRepository.save(message);
      }
      return {
        messages: taken.map(MessageMapper.toMessage),
        unread_left: await this.messageRepository.countUnreadMessages(readerName),
      };
    });
  }
}
