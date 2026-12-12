import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { pageOf, pageSize } from '@/messaging/domain/services/messagePage';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
import type { InboxDto } from './InboxDto';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';

// Lists an inbox without changing anything (ADR 0004), for its agent and for the operator alike.
export class ListInboxUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(agent: string, cursor?: string): Promise<InboxDto> {
    const after = Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor'));
    return this.transaction.run(async () => {
      const recipient = (await this.agentLookup.findNamed(agent)).name;
      await this.messageLookup.checkCursor(recipient, after);
      // One more than a page tells whether another page follows.
      const [listed, open] = await Promise.all([
        this.messageRepository.findOpenMessages(recipient, after, pageSize + 1),
        this.messageRepository.countOpenMessages(recipient),
      ]);
      const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });
      return {
        messages: page.items.map(MessageMapper.toSummary),
        open,
        ...MessageMapper.toNextCursor(page),
      };
    });
  }
}
