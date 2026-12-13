import type { Message, MessageContent } from '@/messaging/domain/entities/Message';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { NewsService } from './NewsService';
import type { ReceiptDto } from './ReceiptDto';
import type { ReplyToMessageRequest } from './ReplyToMessageRequest';

type Stored = { receipt: ReceiptDto; sent: Message[] };

// A reply goes to the other agent of the message it replies to, joins its conversation and acknowledges
// it when the replier received it, all in one transaction (ADRs 0004 and 0006). Every rule is checked
// before the first save.
export class ReplyToMessageUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly news: NewsService,
  ) {}

  // The recipient learns of a new reply only after it is committed (ADR 0008). A replay stores
  // nothing, so it is no news.
  async execute(request: ReplyToMessageRequest): Promise<ReceiptDto> {
    const { receipt, sent } = await this.store(request);
    this.news.afterCommit({ sent });
    return receipt;
  }

  private async store(request: ReplyToMessageRequest): Promise<Stored> {
    const kind = Kind.create(request.kind);
    const body = Body.create(request.body);
    const repliedTo = MessageId.create(request.message, 'message');
    const idempotencyKey = Maybe.fromNullable(request.idempotencyKey).map(IdempotencyKey.create);
    const replier = AgentName.create(request.replier);
    const tokenHash = await AgentToken.create(request.token).hash();
    return this.transaction.run(async () => {
      await this.agentLookup.checkCaller(replier, tokenHash);
      const earlier = await idempotencyKey.fold(
        () => Promise.resolve(Maybe.none<Message>()),
        (key) => this.messageRepository.findBySenderAndKey(replier, key),
      );
      if (earlier.isSome()) {
        return {
          receipt: this.replay(earlier.getOrThrow(), { kind, body, replyTo: repliedTo }),
          sent: [],
        };
      }
      const original = await this.messageLookup.findSentOrReceivedBy(replier, repliedTo);
      const now = this.clock.now();
      const reply = original.reply({
        replier,
        kind,
        id: MessageId.generate(),
        body,
        trust: Maybe.none(),
        initialState: { state: 'unread' },
        sentAt: now,
        idempotencyKey,
      });
      const recipient = await this.agentRepository.findByName(original.otherAgentThan(replier));
      recipient.getOrThrow().checkReceivesMessages();
      if (original.isAddressedTo(replier)) {
        original.acknowledgeBy(replier, now);
      }
      original.settleBy(reply);
      await this.messageRepository.save(reply);
      await this.messageRepository.save(original);
      return { receipt: MessageMapper.toReceipt(reply), sent: [reply] };
    });
  }

  // ADR 0005: the same content stores nothing new and answers the first receipt, even when the
  // reply was an answer that has since settled its question.
  private replay(earlier: Message, content: MessageContent): ReceiptDto {
    earlier.checkRepeatedBy(content);
    return { ...MessageMapper.toReceipt(earlier), replay: true };
  }
}
