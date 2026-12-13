import type { NewsCountDto } from '@/messaging/application/NewsCountDto';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// How a news request ends (ADR 0044): with the agent's news counts, at least one above zero; or
// with none, because a newer request of the same agent replaced it, or the daemon stops.
export type NewsRequestEnd = { news: NewsCountDto | null; replaced: boolean };

// Holds a request from a wake path that runs inside an agent's session until the agent has news,
// marking nothing (ADRs 0009 and 0044). An adapter beside the notifier serves it, when the daemon
// binds one.
export interface NewsRequests {
  // Whether a bound wake path serves news requests at all.
  serves(): boolean;
  // Ends at once when the abort fires, and the news it would have answered waits for the next one.
  open(agent: AgentName, abort: AbortSignal): Promise<NewsRequestEnd>;
}
