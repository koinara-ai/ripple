import type { Transaction } from '../../shared/application/ports/Transaction';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import type { AgentRemovalDto } from './AgentRemovalDto';

export class RemoveAgentUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  execute(name: string): Promise<AgentRemovalDto> {
    return this.transaction.run(async () => {
      const agent = (await this.agentRepository.findByName(AgentName.create(name))).getOrThrow();
      if (!agent.isActive()) {
        return { name, abandoned: 0, already_removed: true };
      }
      agent.remove();
      await this.agentRepository.save(agent);
      return { name, abandoned: 0, already_removed: false };
    });
  }
}
