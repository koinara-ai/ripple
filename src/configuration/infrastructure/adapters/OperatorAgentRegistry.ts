import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';

// The daemon's agents through its operator API (ADR 0013), as `ripple agent` reaches them.
export class OperatorAgentRegistry implements AgentRegistry {
  constructor(private readonly daemonClient: DaemonClient) {}

  async list(): Promise<RegisteredAgent[]> {
    const agents = await this.daemonClient.listAgents();
    return agents.map(({ name, status }) => ({ name, status }));
  }

  register(name: string): Promise<string> {
    return this.daemonClient.addAgent(name);
  }

  rotate(name: string): Promise<string> {
    return this.daemonClient.rotateAgent(name);
  }

  async remove(name: string): Promise<void> {
    await this.daemonClient.removeAgent(name);
  }
}
