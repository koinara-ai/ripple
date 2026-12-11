import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { MessageMapper } from './MessageMapper';
import type { QuestionsDto } from './QuestionsDto';

// Lists the pending questions an agent owes and those it asked, changing nothing (ADR 0006).
// Each list holds the oldest 50 and counts the rest (overview, Tools).
export class ListQuestionsUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(agent: string): Promise<QuestionsDto> {
    const listLimit = 50;
    const agentName = AgentName.create(agent);
    const pending = await this.transaction.run(() =>
      this.messageRepository.findPendingQuestions(agentName),
    );
    const owed = pending.filter((question) => question.isAddressedTo(agentName));
    const asked = pending.filter((question) => question.isSentBy(agentName));
    return {
      owed: owed.slice(0, listLimit).map(MessageMapper.toSummary),
      asked: asked.slice(0, listLimit).map(MessageMapper.toSummary),
      ...(owed.length > listLimit ? { owed_more: owed.length - listLimit } : {}),
      ...(asked.length > listLimit ? { asked_more: asked.length - listLimit } : {}),
    };
  }
}
