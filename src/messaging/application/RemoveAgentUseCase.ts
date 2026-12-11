import type { Transaction } from '../../shared/application/ports/Transaction';
import { DomainError } from '../../shared/domain/DomainError';
import { Maybe } from '../../shared/domain/Maybe';
import type { Agent } from '../domain/entities/Agent';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import type { AgentRemovalDto } from './AgentRemovalDto';

// Removing revokes the token and keeps the agent, so its name is never reissued (ADR 0001) and its
// messages stay. Removing a removed agent succeeds and changes nothing.
export class RemoveAgentUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  execute(name: string): Promise<AgentRemovalDto> {
    return this.transaction.run(async () => {
      const found = await this.findAgent(name);
      if (found.isNone()) {
        throw DomainError.createNotFound(
          'agent_unknown',
          `No agent is named "${name}". ripple agent list shows the agents.`,
        );
      }
      const agent = found.getOrThrow();
      if (!agent.isActive()) {
        return { name, abandoned: 0, already_removed: true };
      }
      agent.remove();
      await this.agentRepository.save(agent);
      return { name, abandoned: 0, already_removed: false };
    });
  }

  private findAgent(name: string): Promise<Maybe<Agent>> {
    return AgentName.parse(name).fold(
      () => Promise.resolve(Maybe.none()),
      (agentName) => this.agentRepository.findByName(agentName),
    );
  }
}
