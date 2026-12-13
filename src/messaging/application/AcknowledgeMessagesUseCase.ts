import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { MessageIds } from '@/messaging/domain/value-objects/MessageIds';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { AuditService } from './AuditService';
import type { MessageLookupService } from './MessageLookupService';

// The most messages one call acknowledges (overview, Tools). The tool advertises it too.
export const acknowledgementLimit = 100;

// Only the recipient acknowledges, and a call is all or nothing (ADR 0004): every message is
// checked before the first is saved. Acknowledging again succeeds and changes nothing, so it is no
// audit event (ADR 0025).
export class AcknowledgeMessagesUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  async execute(recipient: string, token: string, ids: string[]): Promise<void> {
    const recipientName = AgentName.create(recipient);
    const messageIds = MessageIds.create(ids, acknowledgementLimit);
    const tokenHash = await AgentToken.create(token).hash();
    const acknowledged = await this.transaction.run(async () => {
      await this.agentLookup.checkCaller(recipientName, tokenHash);
      const messages = await Promise.all(
        messageIds.list().map((id) => this.messageLookup.findSentOrReceivedBy(recipientName, id)),
      );
      // What the acknowledgement moves, asked before it moves anything (CQS).
      const moving = messages.filter((message) => message.isOpenFor(recipientName));
      const acknowledgedAt = this.clock.now();
      for (const message of messages) {
        message.acknowledgeBy(recipientName, acknowledgedAt);
      }
      for (const message of messages) {
        await this.messageRepository.save(message);
      }
      return moving;
    });
    this.audit.afterCommit({ acknowledged });
  }
}
