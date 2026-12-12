import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type {
  AgentStatus,
  RegisteredAgent,
} from '@/configuration/domain/value-objects/RegisteredAgent';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';

const agentStatuses: AgentStatus[] = ['active', 'removed'];

// The daemon's agents through its operator API (ADR 0013), as `ripple agent` reaches them.
export class OperatorAgentRegistry implements AgentRegistry {
  constructor(private readonly daemonClient: DaemonClient) {}

  async list(): Promise<RegisteredAgent[]> {
    const answer = await this.daemonClient.send('GET', '/operator/agents');
    return answer.readObjects('agents').map((agent) => ({
      name: agent.readText('name'),
      status: agent.readOneOf('status', agentStatuses),
    }));
  }

  async register(name: string): Promise<string> {
    const answer = await this.daemonClient.send('POST', '/operator/agents', { body: { name } });
    return answer.readText('token');
  }

  async rotate(name: string): Promise<string> {
    const answer = await this.daemonClient.send('POST', this.agentPath(name, 'rotate'));
    return answer.readText('token');
  }

  async remove(name: string): Promise<void> {
    await this.daemonClient.send('POST', this.agentPath(name, 'remove'));
  }

  private agentPath(name: string, action: 'rotate' | 'remove'): string {
    return `/operator/agents/${encodeURIComponent(name)}/${action}`;
  }
}
