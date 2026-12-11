import type { AgentStatus } from '@/messaging/domain/entities/Agent';

// An agent as `agents` and the operator API list it, in the wire's names. Its presence is two
// facts the daemon saw, never a verdict (ADR 0023).
export type AgentDto = {
  name: string;
  status: AgentStatus;
  last_seen_at?: string;
  waiting: boolean;
};
