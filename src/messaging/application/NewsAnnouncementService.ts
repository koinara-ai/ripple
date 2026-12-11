import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { NewsSignal } from './ports/NewsSignal';
import type { Notifier } from './ports/Notifier';

// Gives news after a commit, outside its transaction (ADRs 0008 and 0009). Every live wait of an
// agent with news reads the store again. An agent with no live wait is idle, or between two waits,
// so the notifier may wake it; one in a wait is already working on its news.
export class NewsAnnouncementService {
  constructor(
    private readonly newsSignal: NewsSignal,
    private readonly notifier: Notifier,
  ) {}

  announce(agents: AgentName[]): void {
    const idle = this.distinct(agents).filter((agent) => !this.newsSignal.isWaiting(agent));
    this.newsSignal.raise(agents);
    for (const agent of idle) {
      this.notifyHint(agent);
    }
  }

  // ADR 0004: a notification is a hint, and one that fails changes nothing. The send has already
  // succeeded, and the next wait finds the news. An adapter logs its own failures (see Notifier):
  // this is the last guard, so that one that throws anyway never fails the use case.
  private notifyHint(agent: AgentName): void {
    try {
      this.notifier.notify(agent);
    } catch {
      return;
    }
  }

  private distinct(agents: AgentName[]): AgentName[] {
    return agents.filter(
      (agent, position) => agents.findIndex((other) => other.equals(agent)) === position,
    );
  }
}
