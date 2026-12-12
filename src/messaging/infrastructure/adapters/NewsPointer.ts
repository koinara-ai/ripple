import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// The one line a notifier adapter delivers to wake an agent (ADR 0022, ADR 0028): the counts read
// when it is delivered, never a body, and the one action to take. Built here only, so that the
// adapters cannot drift apart.
export class NewsPointer {
  static textFor(agent: AgentName, unread: number): string {
    return `<ripple>${unread} new ${unread === 1 ? 'message' : 'messages'} for ${agent.value}. Call the ripple wait tool.</ripple>`;
  }
}
