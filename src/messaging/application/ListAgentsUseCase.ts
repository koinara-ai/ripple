import type { Agent } from '@/messaging/domain/entities/Agent';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentDto } from './AgentDto';
import type { AgentListDto } from './AgentListDto';
import type { NewsSignal } from './ports/NewsSignal';

// Every agent with its presence: when the store last saw it, and whether a wait of it is open in
// this daemon now (ADR 0023).
export class ListAgentsUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly newsSignal: NewsSignal,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(): Promise<AgentListDto> {
    const agents = await this.transaction.run(() => this.agentRepository.findAll());
    return {
      now: this.clock.now().toISOString(),
      agents: agents.map((agent) => this.toAgentDto(agent)),
    };
  }

  private toAgentDto(agent: Agent): AgentDto {
    const { name, status, lastSeenAt } = agent.toPrimitives();
    return {
      name,
      status,
      ...(lastSeenAt === undefined ? {} : { last_seen_at: lastSeenAt }),
      waiting: this.newsSignal.isWaiting(agent.name),
    };
  }
}
