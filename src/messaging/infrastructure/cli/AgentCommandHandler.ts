import type { CommandOutput } from '../../../shared/infrastructure/cli/CommandFailure';
import type { DaemonAnswer } from '../../../shared/infrastructure/cli/DaemonAnswer';
import type { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';
import { formatTable } from '../../../shared/infrastructure/cli/formatTable';

type AgentAction = 'rotate' | 'remove';

// `ripple agent ...`: operator commands, as clients of the daemon's operator API (ADR 0013).
export class AgentCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async add(name: string): Promise<CommandOutput> {
    const answer = await this.daemonClient.send('POST', '/operator/agents', { name });
    const token = answer.readText('token');
    return {
      stdout: `${token}\n`,
      stderr: `Registered ${name}. Its token is shown only this once: put it in the agent's MCP configuration as the header Authorization: Bearer <token>.\n`,
    };
  }

  async rotate(name: string): Promise<CommandOutput> {
    const answer = await this.daemonClient.send('POST', this.agentPath(name, 'rotate'));
    const token = answer.readText('token');
    return {
      stdout: `${token}\n`,
      stderr: `Rotated the token of ${name}. The old token stopped working: put the new one in the agent's MCP configuration and reconnect it.\n`,
    };
  }

  async remove(name: string): Promise<CommandOutput> {
    const answer = await this.daemonClient.send('POST', this.agentPath(name, 'remove'));
    return { stdout: `${this.describeRemoval(name, answer)}\n`, stderr: '' };
  }

  async list(): Promise<CommandOutput> {
    const answer = await this.daemonClient.send('GET', '/operator/agents');
    const rows = answer
      .readObjects('agents')
      .map((agent) => [agent.readText('name'), agent.readText('status')]);
    if (rows.length === 0) {
      return { stdout: '', stderr: 'No agents yet. Register one with ripple agent add <name>.\n' };
    }
    return { stdout: formatTable(['NAME', 'STATUS'], rows), stderr: '' };
  }

  private describeRemoval(name: string, removal: DaemonAnswer): string {
    if (removal.readBoolean('already_removed')) {
      return `${name} was already removed.`;
    }
    const abandoned = removal.readNumber('abandoned');
    if (abandoned === 0) {
      return `Removed ${name}.`;
    }
    return `Removed ${name} and abandoned ${abandoned} pending ${abandoned === 1 ? 'question' : 'questions'}.`;
  }

  private agentPath(name: string, action: AgentAction): string {
    return `/operator/agents/${encodeURIComponent(name)}/${action}`;
  }
}
