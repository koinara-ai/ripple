import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// Wakes an idle session of an agent that has news (ADR 0009). It gets the agent's name and
// nothing else, and returns at once. Delivery runs in the background, and its retries and failures
// are the adapter's own: an adapter logs them and neither throws nor returns a promise that can
// reject.
export interface Notifier {
  notify(agent: AgentName): void;
}
