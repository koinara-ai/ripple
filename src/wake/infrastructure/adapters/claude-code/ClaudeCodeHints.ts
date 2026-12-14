import { Maybe } from '@/shared/domain/Maybe';
import { claudeCodeHeaders } from './claudeCodeHeaders';

// The inbox socket of each agent's Claude Code session, as its MCP requests report it through a
// headersHelper (ADR 0028): adapter data, a delivery hint and never an address (ADR 0009). Kept in
// memory, since the next request after a restart reports it again. The latest request decides: one
// without a socket forgets it, and so does a rotation or a removal of the agent.
export class ClaudeCodeHints {
  private readonly sockets = new Map<string, string>();

  record(agent: string, headers: Headers): void {
    const socket = headers.get(claudeCodeHeaders.socket);
    if (socket === null || socket === '') {
      this.sockets.delete(agent);
      return;
    }
    this.sockets.set(agent, socket);
  }

  forget(agent: string): void {
    this.sockets.delete(agent);
  }

  socketFor(agent: string): Maybe<string> {
    return Maybe.fromNullable(this.sockets.get(agent));
  }
}
