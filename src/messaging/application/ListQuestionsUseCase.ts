import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageMapper } from './MessageMapper';
import type { QuestionsDto } from './QuestionsDto';

// Lists the pending questions an agent owes and those it asked, changing nothing (ADR 0006).
export class ListQuestionsUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(agent: string): Promise<QuestionsDto> {
    const agentName = AgentName.create(agent);
    const pending = await this.transaction.run(() =>
      this.messageRepository.findPendingQuestions(agentName),
    );
    return {
      owed: pending
        .filter((question) => question.isAddressedTo(agentName))
        .map(MessageMapper.toSummary),
      asked: pending
        .filter((question) => question.isSentBy(agentName))
        .map(MessageMapper.toSummary),
    };
  }
}
