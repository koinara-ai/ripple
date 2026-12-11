import type { Transaction } from '../../shared/application/ports/Transaction';
import { DomainError } from '../../shared/domain/DomainError';
import { Maybe } from '../../shared/domain/Maybe';
import type { Agent } from '../domain/entities/Agent';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentName } from '../domain/value-objects/AgentName';
import { AgentToken } from '../domain/value-objects/AgentToken';

// Returns the agent's new token, shown only this once like the first (ADR 0002). The old token
// stops working when this commits.
export class RotateAgentTokenUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(name: string): Promise<string> {
    const token = AgentToken.generate();
    const tokenHash = await token.hash();
    await this.transaction.run(async () => {
      const agent = await this.findAgent(name);
      if (agent.isNone()) {
        throw DomainError.createNotFound(
          'agent_unknown',
          `No agent is named "${name}". ripple agent list shows the agents.`,
        );
      }
      agent.getOrThrow().rotateToken(tokenHash);
      await this.agentRepository.save(agent.getOrThrow());
    });
    return token.toPrimitives();
  }

  private findAgent(name: string): Promise<Maybe<Agent>> {
    return AgentName.parse(name).fold(
      () => Promise.resolve(Maybe.none()),
      (agentName) => this.agentRepository.findByName(agentName),
    );
  }
}
