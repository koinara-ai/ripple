import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { MessageId } from '../domain/value-objects/MessageId';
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
    const message = (
      await this.transaction.run(() => this.messageRepository.findById(messageId))
    ).getOrThrow();
    const { idempotencyKey, readAt, acknowledgedAt } = message.toPrimitives();
    return {
      message: MessageMapper.toMessage(message),
      idempotency_key: idempotencyKey ?? '',
      read_at: readAt ?? '',
      acknowledged_at: acknowledgedAt ?? '',
    };
  }
}
