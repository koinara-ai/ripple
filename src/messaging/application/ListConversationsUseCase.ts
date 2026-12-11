import type { Transaction } from '../../shared/application/ports/Transaction';
import { Maybe } from '../../shared/domain/Maybe';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import type { ConversationListDto } from './ConversationListDto';
import { ConversationMapper } from './ConversationMapper';

export class ListConversationsUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(agent: string, _cursor?: string): Promise<ConversationListDto> {
    const pageSize = 50;
    const agentName = AgentName.create(agent);
    return this.transaction.run(async () => {
      const listed = await this.messageRepository.findConversations(
        agentName,
        Maybe.none(),
        pageSize,
      );
      return {
        conversations: listed.map((conversation) =>
          ConversationMapper.toEntry(conversation, agentName),
        ),
      };
    });
  }
}
