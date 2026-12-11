import type { Transaction } from '../../shared/application/ports/Transaction';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentLookupService } from './AgentLookupService';
import type { AgentRemovalDto } from './AgentRemovalDto';

// Removing revokes the token and keeps the agent, so its name is never reissued (ADR 0001) and its
// messages stay. Removing a removed agent succeeds and changes nothing.
export class RemoveAgentUseCase {
  private readonly agentLookup: AgentLookupService;

  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {
    this.agentLookup = new AgentLookupService(agentRepository);
  }

  execute(name: string): Promise<AgentRemovalDto> {
    return this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      if (!agent.isActive()) {
        return { name, abandoned: 0, already_removed: true };
      }
      agent.remove();
      await this.agentRepository.save(agent);
      return { name, abandoned: 0, already_removed: false };
    });
  }
}
