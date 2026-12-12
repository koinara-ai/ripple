import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type {
  AgentEntry,
  AgentRemoval,
  DaemonClient,
} from '@/shared/infrastructure/cli/DaemonClient';
import { formatTable } from '@/shared/infrastructure/cli/formatTable';

// `ripple agent ...`: operator commands, as clients of the daemon's operator API (ADR 0013).
export class AgentCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async add(name: string): Promise<CommandOutput> {
    const token = await this.daemonClient.addAgent(name);
    return {
      stdout: `${token}\n`,
      stderr: `Registered ${name}. Its token is shown only this once: put it in the agent's MCP configuration as the header Authorization: Bearer <token>.\n`,
    };
  }

  async rotate(name: string): Promise<CommandOutput> {
    const token = await this.daemonClient.rotateAgent(name);
    return {
      stdout: `${token}\n`,
      stderr: `Rotated the token of ${name}. The old token stopped working: put the new one in the agent's MCP configuration and reconnect it.\n`,
    };
  }

  async remove(name: string): Promise<CommandOutput> {
    const removal = await this.daemonClient.removeAgent(name);
    return { stdout: `${this.describeRemoval(name, removal)}\n`, stderr: '' };
  }

  async list(): Promise<CommandOutput> {
    const rows = (await this.daemonClient.listAgents()).map((agent) => this.toAgentRow(agent));
    if (rows.length === 0) {
      return { stdout: '', stderr: 'No agents yet. Register one with ripple agent add <name>.\n' };
    }
    return { stdout: formatTable(['NAME', 'STATUS', 'LAST SEEN', 'WAITING'], rows), stderr: '' };
  }

  // Presence as the daemon saw it (ADR 0023): `never` when no request of the agent ever came.
  private toAgentRow(agent: AgentEntry): string[] {
    const lastSeen = agent.lastSeenAt.fold(
      () => 'never',
      (lastSeenAt) => lastSeenAt,
    );
    return [agent.name, agent.status, lastSeen, agent.waiting ? 'yes' : 'no'];
  }

  private describeRemoval(name: string, { alreadyRemoved, abandoned }: AgentRemoval): string {
    if (alreadyRemoved) {
      return `${name} was already removed.`;
    }
    if (abandoned === 0) {
      return `Removed ${name}.`;
    }
    return `Removed ${name} and abandoned ${abandoned} pending ${abandoned === 1 ? 'question' : 'questions'}.`;
  }
}
