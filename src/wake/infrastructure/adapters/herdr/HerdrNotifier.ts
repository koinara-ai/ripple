import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { CountNews } from '@/wake/infrastructure/CountNews';
import { NewsPointer } from '@/wake/infrastructure/NewsPointer';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';
import type { HerdrClient, HerdrStatus } from './HerdrClient';
import type { HerdrHint, HerdrHints } from './HerdrHints';

// Wakes an idle agent whose session runs in a Herdr pane by typing a pointer to its news (ADR 0022).
// Delivery runs in the background and a failure is only logged (ADR 0009).
export class HerdrNotifier implements WakeRoute {
  // Agents that got news while their pane was working: woken when Herdr reports the turn over.
  private readonly pending = new Map<string, AgentName>();
  // The last failure logged for each agent, so a Herdr that stays unreachable fills no log.
  private readonly lastFailure = new Map<string, string>();
  // How to unwatch each pane with pending agents: one watch of Herdr's status events per pane,
  // ended once they are woken.
  private readonly watches = new Map<string, () => void>();
  private closed = false;

  constructor(
    private readonly hints: HerdrHints,
    private readonly client: HerdrClient,
    private readonly countNews: CountNews,
    private readonly log: (line: string) => void = console.error,
    // Why a wake typed nothing: silent unless the daemon wires a sink.
    private readonly debug: (line: string) => void = () => {},
  ) {}

  reaches(agent: AgentName): boolean {
    return this.hints.hintFor(agent.value).isSome();
  }

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

  recordHint(agentName: string, headers: Headers): void {
    this.hints.record(agentName, headers);
  }

  // The pane comes only in headers.
  recordToolCall(_agentName: string, _meta: Readonly<Record<string, unknown>>): void {}

  // Fed by Herdr's status events for a pane.
  async statusChanged(pane: string, status: HerdrStatus): Promise<void> {
    if (status !== 'idle' && status !== 'done') {
      return;
    }
    this.watches.get(pane)?.();
    this.watches.delete(pane);
    for (const agent of [...this.pending.values()]) {
      // An agent whose latest request left Herdr is dropped: its news waits for its next wait or
      // next news, and is not routed again.
      if (this.hints.hintFor(agent.value).isNone()) {
        this.pending.delete(agent.value);
        this.explain(agent, 'dropped: it left Herdr');
      }
      // Another report of the same turn may have taken the agent while this one awaited.
      if (this.isInPane(agent, pane) && this.pending.delete(agent.value)) {
        await this.deliver(agent);
      }
    }
  }

  // Ends every watch and every Herdr call, as the client closes them all: after it, nothing is
  // typed or logged (ADR 0013).
  close(): void {
    this.closed = true;
    this.client.close();
  }

  async deliver(agent: AgentName): Promise<void> {
    const found = this.hints.hintFor(agent.value);
    if (found.isNone()) {
      this.explain(agent, 'skipped: no pane hint');
      return;
    }
    try {
      await this.wake(agent, found.getOrThrow());
      this.lastFailure.delete(agent.value);
    } catch (error) {
      this.logFailure(agent, error);
    }
  }

  private watchPane(hint: HerdrHint): void {
    if (this.watches.has(hint.pane)) {
      return;
    }
    const unwatch = this.client.watch(hint, {
      onStatus: (status) => {
        void this.statusChanged(hint.pane, status);
      },
      // A turn that ended between the status check and the subscription sends no event.
      onSubscribed: () => {
        void this.recheck(hint);
      },
      // Forgotten, so the next news opens a new watch. HerdrWatch's contract makes this still the
      // pane's watch.
      onEnd: () => {
        this.watches.delete(hint.pane);
      },
    });
    this.watches.set(hint.pane, unwatch);
  }

  private async recheck(hint: HerdrHint): Promise<void> {
    try {
      await this.statusChanged(hint.pane, await this.client.status(hint));
    } catch (error) {
      for (const agent of this.pending.values()) {
        if (this.isInPane(agent, hint.pane)) {
          this.logFailure(agent, error);
        }
      }
    }
  }

  private isInPane(agent: AgentName, pane: string): boolean {
    const hint = this.hints.hintFor(agent.value);
    return hint.isSome() && hint.getOrThrow().pane === pane;
  }

  private explain(agent: AgentName, reason: string): void {
    if (!this.closed) {
      this.debug(`herdr wake for ${agent.value} ${reason}`);
    }
  }

  private logFailure(agent: AgentName, error: unknown): void {
    const cause = error instanceof Error ? error.message : String(error);
    if (!this.closed && this.lastFailure.get(agent.value) !== cause) {
      this.lastFailure.set(agent.value, cause);
      this.log(`herdr wake for ${agent.value} failed: ${cause}`);
    }
  }

  private async wake(agent: AgentName, hint: HerdrHint): Promise<void> {
    const status = await this.client.status(hint);
    if (this.closed) {
      return;
    }
    if (status === 'working') {
      this.pending.set(agent.value, agent);
      this.watchPane(hint);
    }
    if (status !== 'idle' && status !== 'done') {
      this.explain(
        agent,
        status === 'working'
          ? `deferred: pane ${hint.pane} is working`
          : `skipped: pane ${hint.pane} is ${status}`,
      );
      return;
    }
    // Handled now, so a later turn of the pane has nothing left to type for it (ADR 0022).
    this.pending.delete(agent.value);
    const pointer = NewsPointer.textFor(agent, await this.countNews(agent));
    if (pointer.isNone()) {
      this.explain(agent, 'skipped: no unread news');
      return;
    }
    await this.client.prompt(hint, pointer.getOrThrow());
  }
}
