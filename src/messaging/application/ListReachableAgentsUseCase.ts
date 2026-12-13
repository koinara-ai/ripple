import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentListDto } from './AgentListDto';
import { AgentMapper } from './AgentMapper';
import type { NewsSignal } from './ports/NewsSignal';
import type { ReachLookupService } from './ReachLookupService';

// The agents tool: the caller and the agents it can send to, with their presence (ADRs 0023 and
// 0042). The operator's listing, with no caller, is ListAgentsUseCase.
export class ListReachableAgentsUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly reachLookup: ReachLookupService,
    private readonly newsSignal: NewsSignal,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(caller: string): Promise<AgentListDto> {
    const name = AgentName.create(caller);
    const reachable = await this.transaction.run(async () => {
      const reach = await this.reachLookup.reachOf(name);
      return (await this.agentRepository.findAll()).filter((agent) => reach.sees(agent.name));
    });
    return {
      now: this.clock.now().toISOString(),
      agents: reachable.map((agent) =>
        AgentMapper.toDto(agent, this.newsSignal.isWaiting(agent.name)),
      ),
    };
  }
}
