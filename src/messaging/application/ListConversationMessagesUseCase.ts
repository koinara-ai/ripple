import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { ConversationMessagesDto } from './ConversationMessagesDto';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';

// Lists the messages of one conversation the agent takes part in, named by any of its messages,
// oldest first and without content. It changes nothing (ADRs 0006 and 0014).
export class ListConversationMessagesUseCase {
  constructor(
    private readonly messageLookup: MessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(
    agent: string,
    conversation: string,
    cursor?: string,
  ): Promise<ConversationMessagesDto> {
    const pageSize = 100;
    const agentName = AgentName.create(agent);
    const named = MessageId.create(conversation, 'conversation');
    const after = Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor'));
    return this.transaction.run(async () => {
      const message = await this.messageLookup.findSentOrReceivedBy(agentName, named);
      await this.messageLookup.checkCursor(agentName, after);
      // One more than a page tells whether another page follows.
      const listed = await this.messageRepository.findConversationMessages(
        message.conversation(),
        after,
        pageSize + 1,
      );
      const page = listed.slice(0, pageSize);
      const last = page.at(-1);
      return {
        conversation: message.conversation().toPrimitives(),
        with: message.otherAgentThan(agentName).toPrimitives(),
        messages: page.map(MessageMapper.toSummary),
        ...(listed.length > pageSize && last !== undefined
          ? { next_cursor: last.id.toPrimitives() }
          : {}),
      };
    });
  }
}
