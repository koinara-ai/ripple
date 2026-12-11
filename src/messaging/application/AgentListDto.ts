import type { AgentDto } from './AgentDto';

// `now` is the daemon's clock when it listed: a model does not know the time, and needs it to tell
// how long ago an agent was last seen (ADR 0023).
export type AgentListDto = {
  now: string;
  agents: AgentDto[];
};
