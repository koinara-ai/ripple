import type { Transaction } from '../../shared/application/ports/Transaction';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentToken } from '../domain/value-objects/AgentToken';
import type { AgentLookupService } from './AgentLookupService';

// Returns the agent's new token, shown only this once like the first (ADR 0002). The old token
// stops working when this commits.
export class RotateAgentTokenUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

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
