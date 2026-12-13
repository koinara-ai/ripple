import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { batchLimit } from '@/messaging/domain/services/unreadBatch';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { MessageIds } from '@/messaging/domain/value-objects/MessageIds';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
import type { AuditService } from './AuditService';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { NewsService } from './NewsService';
import type { ReadResultDto } from './ReadResultDto';

// Read's result with no messages and every other field at its largest (NewsService.batchWithin).
const largestFrame = {
  messages: [],
  unread_left: Number.MAX_SAFE_INTEGER,
  not_returned: Array.from({ length: batchLimit }, () => `msg_${'0'.repeat(20)}`),
};

type Read = { result: ReadResultDto; read: Message[] };

export class ReadMessagesUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly news: NewsService,
    private readonly audit: AuditService,
  ) {}

  // The messages it moved to read are audited once the read commits (ADR 0025).
  async execute(reader: string, token: string, ids?: string[]): Promise<ReadResultDto> {
    const readerName = AgentName.create(reader);
    const named = Maybe.fromNullable(ids).map((values) => MessageIds.create(values, batchLimit));
    const tokenHash = await AgentToken.create(token).hash();
    const { result, read } = await this.transaction.run(async () => {
      await this.agentLookup.checkCaller(readerName, tokenHash);
      return named.fold(
        () => this.readOldestUnread(readerName),
        (messageIds) => this.readNamed(readerName, messageIds),
      );
    });
    this.audit.afterCommit({ read });
    return result;
  }

  // The messages left out stay unread and count in unread_left.
  private async readOldestUnread(reader: AgentName): Promise<Read> {
    const unread = await this.messageRepository.findUnreadMessages(reader, batchLimit);
    const { taken } = this.news.batchWithin(unread, largestFrame);
    const read = this.unreadOf(reader, taken);
    await this.news.markRead(reader, taken);
    return { result: await this.buildResult(reader, taken), read };
  }

  // All or nothing (ADR 0004): every id is checked before any message is marked read. The named
  // messages left out are listed, so the reader can ask for them again.
  private async readNamed(reader: AgentName, ids: MessageIds): Promise<Read> {
    const named = await Promise.all(
      ids.list().map((id) => this.messageLookup.findSentOrReceivedBy(reader, id)),
    );
    const { taken, left } = this.news.batchWithin(named, largestFrame);
    const read = this.unreadOf(reader, taken);
    await this.news.markRead(reader, taken);
    const result = await this.buildResult(reader, taken);
    return {
      result:
        left.length === 0
          ? result
          : { ...result, not_returned: left.map((message) => message.id.toPrimitives()) },
      read,
    };
  }

  // What marking them read moves, asked before it moves anything (CQS).
  private unreadOf(reader: AgentName, messages: Message[]): Message[] {
    return messages.filter((message) => message.isUnreadFor(reader));
  }

  private async buildResult(reader: AgentName, messages: Message[]): Promise<ReadResultDto> {
    return {
      messages: messages.map((message) => MessageMapper.toMessageFor(message, reader)),
      unread_left: await this.messageRepository.countUnreadMessages(reader),
    };
  }
}
