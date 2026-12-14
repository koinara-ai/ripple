import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// Wakes an idle session of an agent that has news (ADR 0009). It gets the agent's name and
// nothing else, and returns at once. Delivery runs in the background, and its retries and failures
// are the adapter's own: an adapter logs them and neither throws nor returns a promise that can
// reject.
export interface Notifier {
  notify(agent: AgentName): void;
  // The agent's token was rotated or the agent removed: every delivery hint and held news request
  // of it goes, so nothing reaches the session that used the old token. Its next request with a
  // valid token records a hint again.
  forget(agent: AgentName): void;
}
