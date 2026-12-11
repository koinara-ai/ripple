import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';

// The daemon's agents, as the operator manages them (ADR 0013). Registering and rotating return
// the agent's new token, the only time it is ever shown (ADR 0002).

export interface AgentRegistry {
  list(): Promise<RegisteredAgent[]>;
  register(name: string): Promise<string>;
  rotate(name: string): Promise<string>;
  remove(name: string): Promise<void>;
}
