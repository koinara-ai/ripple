import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';

// Every request to /mcp that passes authentication marks its agent seen: that time is the agent's
// presence in the store, written at most once a minute (ADR 0023).
export class MarkAgentSeenUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(agentName: string): Promise<void> {
    const now = this.clock.now();
    await this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(agentName);
      if (agent.isLastSeenOutdatedAt(now)) {
        agent.markSeenAt(now);
        await this.agentRepository.save(agent);
      }
    });
  }
}
