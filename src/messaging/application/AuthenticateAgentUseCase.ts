import type { Transaction } from '../../shared/application/ports/Transaction';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentToken } from '../domain/value-objects/AgentToken';

export class AuthenticateAgentUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(presentedToken: string): Promise<string> {
    const tokenHash = await AgentToken.create(presentedToken).hash();
    const agent = await this.transaction.run(() => this.agentRepository.findByTokenHash(tokenHash));
    if (agent.isNone() || !agent.getOrThrow().isActive()) {
      throw AgentToken.refusal();
    }
    return agent.getOrThrow().name.toPrimitives();
  }
}
