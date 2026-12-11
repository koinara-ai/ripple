import type { AgentStatus } from '../domain/entities/Agent';

export type AgentDto = {
  name: string;
  status: AgentStatus;
};
