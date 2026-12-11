import { Agent } from '@/messaging/domain/entities/Agent';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';

// Returns the new agent's token: the only time Ripple ever shows it (ADR 0002).
export class AddAgentUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(name: string): Promise<string> {
    const agentName = AgentName.create(name);
    const token = AgentToken.generate();
    const tokenHash = await token.hash();
    await this.transaction.run(async () => {
      const existing = await this.agentRepository.findByName(agentName);
      if (existing.isSome()) {
        throw DomainError.createConflict(
          'agent_name_taken',
          `The name "${name}" is taken. Names are never reissued, even after removal: choose another.`,
        );
      }
      await this.agentRepository.save(Agent.register(agentName, tokenHash));
    });
    return token.toPrimitives();
  }
}
