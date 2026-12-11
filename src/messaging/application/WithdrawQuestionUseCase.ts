import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { NewsAnnouncementService } from './NewsAnnouncementService';

type Withdrawal = { question: MessageSummaryDto; toldOf: AgentName[] };

// Only the asker withdraws its pending question, which becomes abandoned (ADR 0006). The agent it
// was asked of learns of it once committed. Withdrawing an abandoned question changes nothing, so
// it is no news (ADR 0008).
export class WithdrawQuestionUseCase {
  constructor(
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly newsAnnouncement: NewsAnnouncementService,
  ) {}

  async execute(asker: string, question: string): Promise<MessageSummaryDto> {
    const withdrawal = await this.withdraw(
      AgentName.create(asker),
      MessageId.create(question, 'question'),
    );
    this.newsAnnouncement.announce(withdrawal.toldOf);
    return withdrawal.question;
  }

  private withdraw(asker: AgentName, questionId: MessageId): Promise<Withdrawal> {
    return this.transaction.run(async () => {
      const asked = await this.messageLookup.findSentOrReceivedBy(asker, questionId);
      const isAbandonedNow = asked.isPendingQuestion();
      asked.withdrawBy(asker);
      await this.messageRepository.save(asked);
      return {
        question: MessageMapper.toSummary(asked),
        toldOf: isAbandonedNow ? [asked.otherAgentThan(asker)] : [],
      };
    });
  }
}
