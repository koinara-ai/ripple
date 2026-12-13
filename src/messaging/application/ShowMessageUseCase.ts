import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import type { InspectedMessageDto } from './InspectedMessageDto';
import { MessageMapper } from './MessageMapper';

// The operator inspects any message, and inspecting changes nothing (ADR 0004).
export class ShowMessageUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(id: string): Promise<InspectedMessageDto> {
    const messageId = MessageId.create(id, 'id');
    const found = await this.transaction.run(() => this.messageRepository.findById(messageId));
    if (found.isNone()) {
      throw DomainError.createNotFound('message_unknown', `No message has the id ${id}.`, { id });
    }
    const message = found.getOrThrow();
    const { idempotencyKey, readAt, acknowledgedAt, hold, senderBody } = message.toPrimitives();
    return {
      message: MessageMapper.toMessage(message),
      ...(hold === undefined ? {} : { hook: hold.hook, reason: hold.reason }),
      ...(senderBody === undefined ? {} : { sender_body: senderBody }),
      ...(idempotencyKey === undefined ? {} : { idempotency_key: idempotencyKey }),
      ...(readAt === undefined ? {} : { read_at: readAt }),
      ...(acknowledgedAt === undefined ? {} : { acknowledged_at: acknowledgedAt }),
    };
  }
}
