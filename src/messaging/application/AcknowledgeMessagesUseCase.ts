import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageIds } from '../domain/value-objects/MessageIds';
import type { MessageLookupService } from './MessageLookupService';

export class AcknowledgeMessagesUseCase {
  constructor(
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(recipient: string, ids: string[]): Promise<void> {
    const acknowledgeLimit = 100;
    const recipientName = AgentName.create(recipient);
    const messageIds = MessageIds.create(ids, acknowledgeLimit);
    await this.transaction.run(async () => {
      const messages = await Promise.all(
        messageIds.list().map((id) => this.messageLookup.findSentOrReceivedBy(recipientName, id)),
      );
      const acknowledgedAt = this.clock.now();
      for (const message of messages) {
        message.acknowledgeBy(recipientName, acknowledgedAt);
        await this.messageRepository.save(message);
      }
    });
  }
}
