import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageId } from '../domain/value-objects/MessageId';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { MessageSummaryDto } from './MessageSummaryDto';

// Only the asker withdraws its pending question, which becomes abandoned (ADR 0006).
export class WithdrawQuestionUseCase {
  constructor(
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(asker: string, question: string): Promise<MessageSummaryDto> {
    const questionId = MessageId.create(question, 'question');
    const askerName = AgentName.create(asker);
    return this.transaction.run(async () => {
      const asked = await this.messageLookup.findSentOrReceivedBy(askerName, questionId);
      asked.withdrawBy(askerName);
      await this.messageRepository.save(asked);
      return MessageMapper.toSummary(asked);
    });
  }
}
