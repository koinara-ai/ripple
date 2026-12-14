import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';
import type { CountNews } from '@/wake/infrastructure/CountNews';
import { NewsPointer } from '@/wake/infrastructure/NewsPointer';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';
import type { ClaudeCodeHints } from './ClaudeCodeHints';
import type { ClaudeCodeInbox } from './ClaudeCodeInbox';

// Wakes an agent whose session runs in Claude Code by posting a pointer to its news to the
// session's inbox socket (ADR 0028). Claude Code starts a turn with it when the session is idle and
// hands it over between tool calls when it is not, so the adapter tracks no state of the session.
export class ClaudeCodeNotifier implements WakeRoute {
  // The last failure logged for each agent, so a session that is gone fills no log.
  private readonly lastFailure = new Map<string, string>();
  private closed = false;

  constructor(
    private readonly hints: ClaudeCodeHints,
    private readonly inbox: ClaudeCodeInbox,
    private readonly countNews: CountNews,
    private readonly log: (line: string) => void = logLine,
  ) {}

  reaches(agent: AgentName): boolean {
    return this.hints.socketFor(agent.value).isSome();
  }

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

  recordHint(agentName: string, headers: Headers): void {
    this.hints.record(agentName, headers);
  }

  forget(agent: AgentName): void {
    this.hints.forget(agent.value);
  }

  // The socket comes only in headers.
  recordToolCall(_agentName: string, _meta: Readonly<Record<string, unknown>>): void {}

  // Ends every post in flight, as the inbox closes them all: after it, nothing is counted, posted
  // or logged, so a stop waits on no session and reads no closed store (ADR 0013).
  close(): void {
    this.closed = true;
    this.inbox.close();
  }

  async deliver(agent: AgentName): Promise<void> {
    try {
      await this.post(agent);
      this.lastFailure.delete(agent.value);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      if (!this.closed && this.lastFailure.get(agent.value) !== cause) {
        this.lastFailure.set(agent.value, cause);
        this.log(`claude-code wake for ${agent.value} failed: ${cause}`);
      }
    }
  }

  private async post(agent: AgentName): Promise<void> {
    const socket = this.hints.socketFor(agent.value);
    if (socket.isNone() || this.closed) {
      return;
    }
    const pointer = NewsPointer.textFor(agent, await this.countNews(agent));
    if (pointer.isNone() || this.closed) {
      return;
    }
    // A rotation or a removal that commits while the counts are read, or the post connects,
    // forgets the socket: the inbox asks right before it writes.
    await this.inbox.post(socket.getOrThrow(), pointer.getOrThrow(), () =>
      this.hints.socketFor(agent.value).fold(
        // Stryker disable next-line ArrowFunction: undefined is as false as false to the inbox
        () => false,
        (current) => current === socket.getOrThrow(),
      ),
    );
  }
}
