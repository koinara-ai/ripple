import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { CommittedChanges } from './CommittedChanges';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { NewsService } from './NewsService';

type Withdrawal = { question: MessageSummaryDto; changes: CommittedChanges };

// Only the asker withdraws its pending question, which becomes abandoned (ADR 0006). The agent it
// was asked of learns of it once committed. Withdrawing an abandoned question changes nothing, so
// it is no news (ADR 0008).
export class WithdrawQuestionUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly news: NewsService,
  ) {}

  async execute(asker: string, token: string, question: string): Promise<MessageSummaryDto> {
    const askerName = AgentName.create(asker);
    const questionId = MessageId.create(question, 'question');
    const tokenHash = await AgentToken.create(token).hash();
    const withdrawal = await this.withdraw(askerName, tokenHash, questionId);
    this.news.afterCommit(withdrawal.changes);
    return withdrawal.question;
  }

  private withdraw(
    asker: AgentName,
    tokenHash: string,
    questionId: MessageId,
  ): Promise<Withdrawal> {
    return this.transaction.run(async () => {
      await this.agentLookup.checkCaller(asker, tokenHash);
      const asked = await this.messageLookup.findSentOrReceivedBy(asker, questionId);
      const isAbandonedNow = asked.isPendingQuestion();
      asked.withdrawBy(asker);
      await this.messageRepository.save(asked);
      return {
        question: MessageMapper.toSummary(asked),
        changes: { abandoned: isAbandonedNow ? [asked] : [] },
      };
    });
  }
}
