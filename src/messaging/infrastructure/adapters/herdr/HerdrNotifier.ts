import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HerdrClient, HerdrStatus } from './HerdrClient';
import type { HerdrHint, HerdrHints } from './HerdrHints';

// Wakes an idle agent whose session runs in a Herdr pane by typing a pointer to its news (ADR 0022).
// Delivery runs in the background and a failure is only logged (ADR 0009).
export class HerdrNotifier implements Notifier {
  // Agents that got news while their pane was working: woken when Herdr reports the turn over.
  private readonly pending = new Map<string, AgentName>();
  // The last failure logged for each agent, so a Herdr that stays unreachable fills no log.
  private readonly lastFailure = new Map<string, string>();
  // One watch of Herdr's status events per pane with pending agents, closed once they are woken.
  private readonly watches = new Map<string, () => void>();

  constructor(
    private readonly hints: HerdrHints,
    private readonly client: HerdrClient,
    private readonly countUnread: (agent: AgentName) => Promise<number>,
    private readonly log: (line: string) => void = console.error,
  ) {}

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

  // Fed by Herdr's status events for a pane.
  async statusChanged(pane: string, status: HerdrStatus): Promise<void> {
    if (status !== 'idle' && status !== 'done') {
      return;
    }
    this.watches.get(pane)?.();
    this.watches.delete(pane);
    for (const agent of [...this.pending.values()]) {
      if (this.isInPane(agent, pane)) {
        this.pending.delete(agent.value);
        await this.deliver(agent);
      }
    }
  }

  private watchPane(hint: HerdrHint): void {
    if (!this.watches.has(hint.pane)) {
      this.watches.set(
        hint.pane,
        this.client.watch(hint, (status) => {
          void this.statusChanged(hint.pane, status);
        }),
      );
    }
  }

  private isInPane(agent: AgentName, pane: string): boolean {
    const hint = this.hints.hintFor(agent.value);
    return hint.isSome() && hint.getOrThrow().pane === pane;
  }

  async deliver(agent: AgentName): Promise<void> {
    const found = this.hints.hintFor(agent.value);
    if (found.isNone()) {
      return;
    }
    try {
      await this.wake(agent, found.getOrThrow());
      this.lastFailure.delete(agent.value);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      if (this.lastFailure.get(agent.value) !== cause) {
        this.lastFailure.set(agent.value, cause);
        this.log(`herdr wake for ${agent.value} failed: ${cause}`);
      }
    }
  }

  private async wake(agent: AgentName, hint: HerdrHint): Promise<void> {
    const status = await this.client.status(hint);
    if (status === 'working') {
      this.pending.set(agent.value, agent);
      this.watchPane(hint);
    }
    if (status !== 'idle' && status !== 'done') {
      return;
    }
    const unread = await this.countUnread(agent);
    if (unread === 0) {
      return;
    }
    await this.client.prompt(
      hint,
      `<ripple>${unread} new ${unread === 1 ? 'message' : 'messages'} for ${agent.value}. Call the ripple wait tool.</ripple>`,
    );
  }
}
