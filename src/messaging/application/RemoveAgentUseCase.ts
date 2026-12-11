import type { Transaction } from '../../shared/application/ports/Transaction';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import type { AgentLookupService } from './AgentLookupService';
import type { AgentRemovalDto } from './AgentRemovalDto';

// Removing revokes the token and keeps the agent, so its name is never reissued (ADR 0001) and its
// messages stay. In the same transaction it abandons every pending question the agent asked or
// was asked (ADR 0006). Removing a removed agent succeeds and changes nothing.
export class RemoveAgentUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  execute(name: string): Promise<AgentRemovalDto> {
    return this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      if (!agent.isActive()) {
        return { name, abandoned: 0, already_removed: true };
      }
      const pending = await this.messageRepository.findPendingQuestions(agent.name);
      agent.remove();
      for (const question of pending) {
        question.abandonOnRemovalOf(agent.name);
      }
      await this.agentRepository.save(agent);
      for (const question of pending) {
        await this.messageRepository.save(question);
      }
      return { name, abandoned: pending.length, already_removed: false };
    });
  }
}
