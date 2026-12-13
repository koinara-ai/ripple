import type { Agent } from '@/messaging/domain/entities/Agent';
import type { AgentDto } from './AgentDto';

// An agent as both listings show it, with its presence: whether a wait of it is open now (ADR 0023).
export class AgentMapper {
  static toDto(agent: Agent, waiting: boolean): AgentDto {
    const { name, status, lastSeenAt } = agent.toPrimitives();
    return {
      name,
      status,
      ...(lastSeenAt === undefined ? {} : { last_seen_at: lastSeenAt }),
      waiting,
    };
  }
}
