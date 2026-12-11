import type { AgentName } from '../../domain/value-objects/AgentName';

// Wakes an idle session of an agent that has news (ADR 0009). It gets the agent's name and
// nothing else, returns at once and never fails the use case: delivery, retries and failures are
// the adapter's own.
export interface Notifier {
  notify(agent: AgentName): void;
}
