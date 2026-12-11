import type { Transaction } from '../../shared/application/ports/Transaction';
import { Maybe } from '../../shared/domain/Maybe';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageId } from '../domain/value-objects/MessageId';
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
    _cursor?: string,
  ): Promise<ConversationMessagesDto> {
    const pageSize = 100;
    const agentName = AgentName.create(agent);
    const named = MessageId.create(conversation, 'conversation');
    return this.transaction.run(async () => {
      const message = await this.messageLookup.findSentOrReceivedBy(agentName, named);
      const listed = await this.messageRepository.findConversationMessages(
        message.conversation(),
        Maybe.none(),
        pageSize,
      );
      return {
        conversation: message.conversation().toPrimitives(),
        with: message.otherAgentThan(agentName).toPrimitives(),
        messages: listed.map(MessageMapper.toSummary),
      };
    });
  }
}
