import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentDto } from './AgentDto';

export class ListAgentsUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(): Promise<AgentDto[]> {
    const agents = await this.transaction.run(() => this.agentRepository.findAll());
    return agents.map((agent) => {
      const { name, status } = agent.toPrimitives();
      return { name, status };
    });
  }
}
