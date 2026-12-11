import type { Transaction } from '../../shared/application/ports/Transaction';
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
      const agent = (await this.agentRepository.findByName(AgentName.create(name))).getOrThrow();
      agent.rotateToken(tokenHash);
      await this.agentRepository.save(agent);
    });
    return token.toPrimitives();
  }
}
