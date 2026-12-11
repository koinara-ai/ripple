import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HerdrClient } from './HerdrClient';
import type { HerdrHints } from './HerdrHints';

export class HerdrNotifier implements Notifier {
  constructor(
    private readonly hints: HerdrHints,
    private readonly client: HerdrClient,
    private readonly countUnread: (agent: AgentName) => Promise<number>,
  ) {}

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

  async deliver(agent: AgentName): Promise<void> {
    const found = this.hints.hintFor(agent.value);
    if (found.isNone()) {
      return;
    }
    const hint = found.getOrThrow();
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
