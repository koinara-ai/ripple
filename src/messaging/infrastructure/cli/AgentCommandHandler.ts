import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type {
  AgentContacts,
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

  async setContacts(name: string, contacts: string[]): Promise<CommandOutput> {
    return this.describeContacts(name, await this.daemonClient.setContacts(name, contacts));
  }

  async clearContacts(name: string): Promise<CommandOutput> {
    return this.describeContacts(name, await this.daemonClient.setContacts(name, []));
  }

  async showContacts(name: string): Promise<CommandOutput> {
    return this.describeContacts(name, await this.daemonClient.showContacts(name));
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

  // The daemon answers the contacts in name order. A scoped agent with none left reaches no other
  // agent, which an empty stdout alone would not tell (ADR 0042).
  private describeContacts(name: string, { scoped, contacts }: AgentContacts): CommandOutput {
    if (contacts.length > 0) {
      return { stdout: contacts.map((contact) => `${contact}\n`).join(''), stderr: '' };
    }
    const stderr = scoped
      ? `${name} is scoped and has no contacts left: it sees and sends to no other agent until you set or clear its contacts.\n`
      : `${name} is not scoped: it sees and sends to every agent that is not scoped.\n`;
    return { stdout: '', stderr };
  }

  // What the removal did besides revoking the token: the questions it abandoned and the messages
  // held for the agent that it rejected (ADR 0025).
  private describeRemoval(
    name: string,
    { alreadyRemoved, abandoned, rejected }: AgentRemoval,
  ): string {
    if (alreadyRemoved) {
      return `${name} was already removed.`;
    }
    const questions = `abandoned ${abandoned} pending ${abandoned === 1 ? 'question' : 'questions'}`;
    const held = `rejected ${rejected} held ${rejected === 1 ? 'message' : 'messages'}`;
    if (abandoned > 0 && rejected > 0) {
      return `Removed ${name}, ${questions} and ${held}.`;
    }
    if (abandoned > 0) {
      return `Removed ${name} and ${questions}.`;
    }
    return rejected > 0 ? `Removed ${name} and ${held}.` : `Removed ${name}.`;
  }
}
