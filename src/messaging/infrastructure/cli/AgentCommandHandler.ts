import type { CommandOutput } from '../../../shared/infrastructure/cli/CommandFailure';
import type { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';

// `ripple agent ...`: operator commands, as clients of the daemon's operator API (ADR 0013).
export class AgentCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async add(name: string): Promise<CommandOutput> {
    const { body } = await this.daemonClient.send('POST', '/operator/agents', { name });
    const token = this.daemonClient.readField(body, 'token');
    return {
      stdout: `${token}\n`,
      stderr: `Registered ${name}. Its token is shown only this once: put it in the agent's MCP configuration as the header Authorization: Bearer <token>.\n`,
    };
  }
}
