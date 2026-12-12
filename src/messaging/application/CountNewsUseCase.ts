import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Transaction } from '@/shared/application/ports/Transaction';

// Counts the unread messages a notifier's pointer announces, changing nothing (ADR 0009): the
// count is read when the pointer goes out, in a transaction of its own (ADR 0012).
export class CountNewsUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  execute(agent: string): Promise<number> {
    return this.transaction.run(() =>
      this.messageRepository.countUnreadMessages(AgentName.create(agent)),
    );
  }
}
