import type { Transaction } from '../../shared/application/ports/Transaction';
import { DomainError } from '../../shared/domain/DomainError';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import { AgentToken } from '../domain/value-objects/AgentToken';

// ADR 0015: every refusal reads the same, so a caller cannot tell an unknown token from a revoked one.
const refusal = () =>
  DomainError.createNotFound(
    'token_invalid',
    'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
  );

export class AuthenticateAgentUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(presentedToken: string): Promise<string> {
    if (!AgentToken.isWellFormed(presentedToken)) {
      throw refusal();
    }
    const tokenHash = await AgentToken.create(presentedToken).hash();
    const agent = await this.transaction.run(() => this.agentRepository.findByTokenHash(tokenHash));
    if (agent.isNone() || !agent.getOrThrow().isActive()) {
      throw refusal();
    }
    return agent.getOrThrow().name.toPrimitives();
  }
}
