import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';

// The daemon's one notifier: the wake routes the `wake` list binds, in its order (ADR 0022). For
// each news it notifies the first route that reaches the agent, and no other, so no agent gets two
// pointers for one news. Over no route it does nothing, and an agent learns of news by waiting.
// After close each route delivers nothing of its own accord (ADR 0013), so it keeps no flag.
export class WakeRoutes implements Notifier {
  constructor(private readonly routes: readonly WakeRoute[]) {}

  notify(agent: AgentName): void {
    this.routes.find((route) => route.reaches(agent))?.notify(agent);
  }

  recordHint(agentName: string, headers: Headers): void {
    for (const route of this.routes) {
      route.recordHint(agentName, headers);
    }
  }

  recordToolCall(agentName: string, meta: Readonly<Record<string, unknown>>): void {
    for (const route of this.routes) {
      route.recordToolCall(agentName, meta);
    }
  }

  close(): void {
    for (const route of this.routes) {
      route.close();
    }
  }
}
