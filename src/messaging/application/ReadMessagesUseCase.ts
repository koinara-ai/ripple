import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { batchLimit, resultLimit, takeBatch } from '@/messaging/domain/services/unreadBatch';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { MessageIds } from '@/messaging/domain/value-objects/MessageIds';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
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
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(reader: string, token: string, ids?: string[]): Promise<ReadResultDto> {
    const readerName = AgentName.create(reader);
    const named = Maybe.fromNullable(ids).map((values) => MessageIds.create(values, batchLimit));
    const tokenHash = await AgentToken.create(token).hash();
    return this.transaction.run(async () => {
      await this.agentLookup.checkCaller(readerName, tokenHash);
      return named.fold(
        () => this.readOldestUnread(readerName),
        (messageIds) => this.readNamed(readerName, messageIds),
      );
    });
  }

  // The messages left out stay unread and count in unread_left.
  private async readOldestUnread(reader: AgentName): Promise<ReadResultDto> {
    const unread = await this.messageRepository.findUnreadMessages(reader, batchLimit);
    const { taken } = takeBatch(unread, roomForMessages(), sizeInResult);
    return this.readBatch(reader, taken);
  }

  // All or nothing (ADR 0004): every id is checked before any message is marked read. The named
  // messages left out are listed, so the reader can ask for them again.
  private async readNamed(reader: AgentName, ids: MessageIds): Promise<ReadResultDto> {
    const named = await Promise.all(
      ids.list().map((id) => this.messageLookup.findSentOrReceivedBy(reader, id)),
    );
    const { taken, left } = takeBatch(named, roomForMessages(), sizeInResult);
    const result = await this.readBatch(reader, taken);
    return left.length === 0
      ? result
      : { ...result, not_returned: left.map((message) => message.id.toPrimitives()) };
  }

  // Reading marks a message read only for its recipient, in the transaction that returns it (ADR 0004).
  private async readBatch(reader: AgentName, messages: Message[]): Promise<ReadResultDto> {
    const readAt = this.clock.now();
    for (const message of messages) {
      message.readBy(reader, readAt);
      await this.messageRepository.save(message);
    }
    return {
      messages: messages.map(MessageMapper.toMessage),
      unread_left: await this.messageRepository.countUnreadMessages(reader),
    };
  }
}
