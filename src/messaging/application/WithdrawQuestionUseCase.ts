import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageId } from '../domain/value-objects/MessageId';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { NewsAnnouncementService } from './NewsAnnouncementService';

type Withdrawal = { question: MessageSummaryDto; toldOf: AgentName[] };

// Only the asker withdraws its pending question, which becomes abandoned (ADR 0006). The agent it
// was asked of learns of it once committed, while it has not been told (ADR 0008).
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
      asked.withdrawBy(asker);
      await this.messageRepository.save(asked);
      const recipient = asked.otherAgentThan(asker);
      return {
        question: MessageMapper.toSummary(asked),
        toldOf: asked.isUntoldAbandonmentFor(recipient) ? [recipient] : [],
      };
    });
  }
}
