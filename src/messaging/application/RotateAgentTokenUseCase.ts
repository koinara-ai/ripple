import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { NewsService } from './NewsService';

// Returns the agent's new token, shown only this once like the first (ADR 0002). The old token
// stops working when this commits, and the agent's live waits, which came with it, end then: the
// signal sends them back to check their token. That is not news, so nobody is notified (ADR 0008).
export class RotateAgentTokenUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
    private readonly news: NewsService,
  ) {}

  async execute(name: string): Promise<string> {
    const token = AgentToken.generate();
    const tokenHash = await token.hash();
    const agent = await this.transaction.run(async () => {
      const found = await this.agentLookup.findNamed(name);
      found.rotateToken(tokenHash);
      await this.agentRepository.save(found);
      return found;
    });
    this.news.afterCommit({ revoked: [agent.name] });
    return token.toPrimitives();
  }
}
