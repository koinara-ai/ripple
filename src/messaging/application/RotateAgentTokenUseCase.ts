import type { Transaction } from '../../shared/application/ports/Transaction';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentToken } from '../domain/value-objects/AgentToken';
import { AgentLookupService } from './AgentLookupService';

// Returns the agent's new token, shown only this once like the first (ADR 0002). The old token
// stops working when this commits.
export class RotateAgentTokenUseCase {
  private readonly agentLookup: AgentLookupService;

  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {
    this.agentLookup = new AgentLookupService(agentRepository);
  }

  async execute(name: string): Promise<string> {
    const token = AgentToken.generate();
    const tokenHash = await token.hash();
    await this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      agent.rotateToken(tokenHash);
      await this.agentRepository.save(agent);
    });
    return token.toPrimitives();
  }
}
