import type { Transaction } from '../../shared/application/ports/Transaction';
import { Maybe } from '../../shared/domain/Maybe';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { AgentLookupService } from './AgentLookupService';
import type { InboxDto } from './InboxDto';
import { MessageMapper } from './MessageMapper';

const pageSize = 100;

// Lists an inbox without changing anything (ADR 0004), for its agent and for the operator alike.
export class ListInboxUseCase {
  private readonly agentLookup: AgentLookupService;

  constructor(
    agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {
    this.agentLookup = new AgentLookupService(agentRepository);
  }

  execute(agent: string): Promise<InboxDto> {
    return this.transaction.run(async () => {
      const recipient = (await this.agentLookup.findNamed(agent)).name;
      const [page, open] = await Promise.all([
        this.messageRepository.findOpenMessages(recipient, Maybe.none(), pageSize),
        this.messageRepository.countOpenMessages(recipient),
      ]);
      return { messages: page.map(MessageMapper.toSummary), open };
    });
  }
}
