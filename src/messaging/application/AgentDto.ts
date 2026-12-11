import type { AgentStatus } from '@/messaging/domain/entities/Agent';

export type AgentDto = {
  name: string;
  status: AgentStatus;
};
