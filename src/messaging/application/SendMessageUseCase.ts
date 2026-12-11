import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import { DomainError } from '../../shared/domain/DomainError';
import { Maybe } from '../../shared/domain/Maybe';
import type { Agent } from '../domain/entities/Agent';
import { Message } from '../domain/entities/Message';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { Address } from '../domain/value-objects/Address';
import { AgentName } from '../domain/value-objects/AgentName';
import { Body } from '../domain/value-objects/Body';
import { IdempotencyKey } from '../domain/value-objects/IdempotencyKey';
import { Kind } from '../domain/value-objects/Kind';
import type { ReceiptDto } from './ReceiptDto';
import type { SendMessageRequest } from './SendMessageRequest';

export class SendMessageUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(request: SendMessageRequest): Promise<ReceiptDto> {
    const kind = Kind.startingConversation(request.kind);
    const body = Body.create(request.body);
    const idempotencyKey = Maybe.fromNullable(request.idempotencyKey).map(IdempotencyKey.create);
    const sender = AgentName.create(request.sender);
    return this.transaction.run(async () => {
      const earlier = await idempotencyKey.fold(
        () => Promise.resolve(Maybe.none<Message>()),
        (key) => this.messageRepository.findBySenderAndKey(sender, key),
      );
      if (earlier.isSome()) {
        return { ...this.receiptOf(earlier.getOrThrow()), replay: true };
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
      return this.receiptOf(message);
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
    if (!recipient.isActive()) {
      throw DomainError.createConflict(
        'recipient_removed',
        `${to} was removed and will never read a message.`,
      );
    }
    return recipient;
  }

  private receiptOf(message: Message): ReceiptDto {
    const { id, conversation, recipient, sentAt } = message.toPrimitives();
    return { id, conversation, to: recipient, sent_at: sentAt, replay: false };
  }
}
