import type { NewsCountDto } from '@/messaging/application/NewsCountDto';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { NewsPointer } from '@/messaging/infrastructure/adapters/NewsPointer';
import type { ClaudeCodeHints } from './ClaudeCodeHints';
import type { ClaudeCodeInbox } from './ClaudeCodeInbox';

// Wakes an agent whose session runs in Claude Code by posting a pointer to its news to the
// session's inbox socket (ADR 0028). Claude Code starts a turn with it when the session is idle and
// hands it over between tool calls when it is not, so the adapter tracks no state of the session.
export class ClaudeCodeNotifier implements Notifier {
  // The last failure logged for each agent, so a session that is gone fills no log.
  private readonly lastFailure = new Map<string, string>();
  private closed = false;

  constructor(
    private readonly hints: ClaudeCodeHints,
    private readonly inbox: ClaudeCodeInbox,
    private readonly countNews: (agent: AgentName) => Promise<NewsCountDto>,
    private readonly log: (line: string) => void = console.error,
  ) {}

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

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
    await this.inbox.post(socket.getOrThrow(), pointer.getOrThrow());
  }
}
