import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import { Maybe } from '../../shared/domain/Maybe';
import type { Message } from '../domain/entities/Message';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { batchLimit, resultLimit, takeBatch } from '../domain/services/unreadBatch';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageIds } from '../domain/value-objects/MessageIds';
import type { MessageLookupService } from './MessageLookupService';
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
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(reader: string, ids?: string[]): Promise<ReadResultDto> {
    const readerName = AgentName.create(reader);
    const named = Maybe.fromNullable(ids).map((values) => MessageIds.create(values, batchLimit));
    return this.transaction.run(async () => {
      const candidates = await named.fold(
        () => this.messageRepository.findUnreadMessages(readerName, batchLimit),
        (messageIds) => this.findNamed(readerName, messageIds),
      );
      const { taken, left } = takeBatch(candidates, roomForMessages(), sizeInResult);
      await this.markRead(readerName, taken);
      // Without ids, the messages left out stay unread and count in unread_left.
      return {
        messages: taken.map(MessageMapper.toMessage),
        unread_left: await this.messageRepository.countUnreadMessages(readerName),
        ...(named.isSome() && left.length > 0
          ? { not_returned: left.map((message) => message.id.toPrimitives()) }
          : {}),
      };
    });
  }

  // Reading marks a message read only for its recipient, in the transaction that returns it (ADR 0004).
  private async markRead(reader: AgentName, messages: Message[]): Promise<void> {
    const readAt = this.clock.now();
    for (const message of messages) {
      message.readBy(reader, readAt);
      await this.messageRepository.save(message);
    }
  }

  // All or nothing (ADR 0004): every id is checked before any message is marked read.
  private findNamed(reader: AgentName, ids: MessageIds): Promise<Message[]> {
    return Promise.all(ids.list().map((id) => this.messageLookup.findSentOrReceivedBy(reader, id)));
  }
}
