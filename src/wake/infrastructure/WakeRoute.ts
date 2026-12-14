import type { NewsRequestEnd } from '@/messaging/application/ports/NewsRequests';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// One bound wake kind, as the composite notifier routes news through it (ADR 0022). Each one knows,
// from the delivery hints the agents' MCP requests report, whether it can reach an agent now.
export interface WakeRoute {
  // Read from the route's in-memory hints, so it is synchronous and does no I/O.
  reaches(agent: AgentName): boolean;
  // Returns at once; delivery runs in the background, and its failures are only logged (ADR 0009).
  notify(agent: AgentName): void;
  // Every authenticated MCP request: a request without the route's headers clears its hint.
  recordHint(agentName: string, headers: Headers): void;
  // Every tool call, before its tool runs: the `_meta` it carries, or an empty record. A route that
  // reads no metadata ignores it.
  recordToolCall(agentName: string, meta: Readonly<Record<string, unknown>>): void;
  // The agent's token stopped: its hint, marks and held request go (Notifier.forget).
  forget(agent: AgentName): void;
  // Ends what the route holds open, before the store closes on a stop (ADR 0013).
  close(): void;
  // Only a route that a wake path inside the session calls: holds its news request (ADR 0044).
  open?(agent: AgentName, abort: AbortSignal): Promise<NewsRequestEnd>;
}
