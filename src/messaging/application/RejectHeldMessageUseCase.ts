import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { HeldMessageLookupService } from './HeldMessageLookupService';
import type { HoldDecisionDto } from './HoldDecisionDto';
import type { CommittedChanges, NewsService } from './NewsService';

// The operator rejects a held message, for good, and runs no hook: it has decided. A rejected
// question is abandoned, and a rejected answer frees its question for another answer; the sender
// is told (ADR 0025).
export class RejectHeldMessageUseCase {
  constructor(
    private readonly heldLookup: HeldMessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly news: NewsService,
  ) {}

  async execute(id: string): Promise<HoldDecisionDto> {
    const messageId = MessageId.create(id, 'id');
    const changes = await this.transaction.run(() => this.reject(messageId));
    this.news.afterCommit(changes);
    return { id, state: 'rejected' };
  }

  private async reject(id: MessageId): Promise<CommittedChanges> {
    const message = await this.heldLookup.findHeld(id);
    const question = await this.heldLookup.findAnsweredQuestion(message);
    message.reject([]);
    await this.messageRepository.save(message);
    await question.fold(
      async () => {},
      async (answered) => {
        answered.freeHeldAnswer();
        await this.messageRepository.save(answered);
      },
    );
    // A rejection, a rejected question's included, is news to its sender.
    return { heldOrRejected: [message] };
  }
}
