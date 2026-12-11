import type { Agent } from '@/messaging/domain/entities/Agent';
import { Message, type MessageContent } from '@/messaging/domain/entities/Message';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { Address } from '@/messaging/domain/value-objects/Address';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import { MessageMapper } from './MessageMapper';
import type { NewsAnnouncementService } from './NewsAnnouncementService';
import type { ReceiptDto } from './ReceiptDto';
import type { SendMessageRequest } from './SendMessageRequest';

export class SendMessageUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly newsAnnouncement: NewsAnnouncementService,
  ) {}

  // The recipient learns of a new message only after it is committed (ADR 0008). A replay stores
  // nothing, so it is no news.
  async execute(request: SendMessageRequest): Promise<ReceiptDto> {
    const receipt = await this.store(request);
    if (!receipt.replay) {
      this.newsAnnouncement.announce([AgentName.fromPrimitives(receipt.to)]);
    }
    return receipt;
  }

  private store(request: SendMessageRequest): Promise<ReceiptDto> {
    const kind = Kind.createForFirstMessage(request.kind);
    const body = Body.create(request.body);
    const idempotencyKey = Maybe.fromNullable(request.idempotencyKey).map(IdempotencyKey.create);
    const sender = AgentName.create(request.sender);
    return this.transaction.run(async () => {
      const earlier = await idempotencyKey.fold(
        () => Promise.resolve(Maybe.none<Message>()),
        (key) => this.messageRepository.findBySenderAndKey(sender, key),
      );
      if (earlier.isSome()) {
        return this.replay(earlier.getOrThrow(), { to: request.to, kind, body });
      }
      const recipient = await this.findRecipient(request.to);
      const message = Message.send({
        sender,
        recipient: recipient.name,
        kind,
        body,
        sentAt: this.clock.now(),
        idempotencyKey,
      });
      await this.messageRepository.save(message);
      return MessageMapper.toReceipt(message);
    });
  }

  private async findRecipient(to: string): Promise<Agent> {
    const found = await Address.create(to)
      .agentName()
      .fold(
        () => Promise.resolve(Maybe.none<Agent>()),
        (name) => this.agentRepository.findByName(name),
      );
    if (found.isNone()) {
      throw DomainError.createNotFound(
        'recipient_unknown',
        `No agent is named "${to}". Call agents for the names you can send to.`,
      );
    }
    const recipient = found.getOrThrow();
    recipient.checkReceivesMessages();
    return recipient;
  }

  // ADR 0005: the same content stores nothing new and answers the first receipt.
  private replay(earlier: Message, content: MessageContent): ReceiptDto {
    earlier.checkRepeatedBy(content);
    return { ...MessageMapper.toReceipt(earlier), replay: true };
  }
}
