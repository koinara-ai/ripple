import type { Agent } from '@/messaging/domain/entities/Agent';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

// Finds an agent by its name: the one an operator names, or the authenticated agent's own. A
// malformed name names no agent, so it gets agent_unknown like any other name that no agent has
// (overview, Operator API). Removed agents are found. It also checks that a caller still holds the
// token its call came with, which a removed agent never does.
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

  // A removal or a rotation can commit after a request was authenticated, so every tool that
  // writes for its caller, and each read of a wait, checks inside its own transaction that the
  // token the call came with is still its agent's: none writes for an old token (ADR 0002, #271).
  async checkCaller(name: AgentName, tokenHash: string): Promise<void> {
    const agent = await this.agentRepository.findByName(name);
    agent.fold(
      () => {
        throw AgentToken.refusal();
      },
      (found) => found.checkToken(tokenHash),
    );
  }
}
