import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HerdrClient } from './HerdrClient';
import type { HerdrHint, HerdrHints } from './HerdrHints';

// Wakes an idle agent whose session runs in a Herdr pane by typing a pointer to its news (ADR 0022).
// Delivery runs in the background and a failure is only logged (ADR 0009).
export class HerdrNotifier implements Notifier {
  constructor(
    private readonly hints: HerdrHints,
    private readonly client: HerdrClient,
    private readonly countUnread: (agent: AgentName) => Promise<number>,
    private readonly log: (line: string) => void = console.error,
  ) {}

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

  async deliver(agent: AgentName): Promise<void> {
    const found = this.hints.hintFor(agent.value);
    if (found.isNone()) {
      return;
    }
    try {
      await this.wake(agent, found.getOrThrow());
    } catch (error) {
      this.log(
        `herdr wake for ${agent.value} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async wake(agent: AgentName, hint: HerdrHint): Promise<void> {
    const status = await this.client.status(hint);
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
