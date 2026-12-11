import { DomainError } from '../../shared/domain/DomainError';
import { Maybe } from '../../shared/domain/Maybe';
import type { Agent } from '../domain/entities/Agent';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentName } from '../domain/value-objects/AgentName';

// Finds the agent an operator names. A malformed name names no agent, so it gets agent_unknown
// like any other name that no agent has (overview, Operator API). Removed agents are found.
export class AgentLookupService {
  constructor(private readonly agentRepository: AgentRepository) {}

  async findNamed(name: string): Promise<Agent> {
    const found = await AgentName.parse(name).fold(
      () => Promise.resolve(Maybe.none<Agent>()),
      (agentName) => this.agentRepository.findByName(agentName),
    );
    if (found.isNone()) {
      throw DomainError.createNotFound(
        'agent_unknown',
        `No agent is named "${name}". ripple agent list shows the agents.`,
      );
    }
    return found.getOrThrow();
  }
}
