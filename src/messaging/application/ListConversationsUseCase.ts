import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { pageOf } from '@/messaging/domain/services/messagePage';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { ConversationListDto } from './ConversationListDto';
import { ConversationMapper } from './ConversationMapper';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';

// Lists an agent's conversations by their latest message, newest first, without changing anything
// (ADR 0014). A page ends at the latest message of its last conversation, the next page's cursor.
export class ListConversationsUseCase {
  constructor(
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(agent: string, cursor?: string): Promise<ConversationListDto> {
    const pageSize = 50;
    const agentName = AgentName.create(agent);
    const before = Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor'));
    return this.transaction.run(async () => {
      await this.messageLookup.checkCursor(agentName, before);
      // One more than a page tells whether another page follows.
      const listed = await this.messageRepository.findConversations(
        agentName,
        before,
        pageSize + 1,
      );
      const page = pageOf(listed, {
        cursorOf: (conversation) => conversation.latest().id,
        pageSize,
      });
      return {
        conversations: page.items.map((conversation) =>
          ConversationMapper.toEntry(conversation, agentName),
        ),
        ...MessageMapper.toNextCursor(page),
      };
    });
  }
}
