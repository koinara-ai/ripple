import type { NewsRequestEnd, NewsRequests } from '@/messaging/application/ports/NewsRequests';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';

// The daemon's one notifier: the wake routes the `wake` list binds, in its order (ADR 0022). For
// each news it notifies the first route that reaches the agent, and no other, so no agent gets two
// pointers for one news. Over no route it does nothing, and an agent learns of news by waiting.
// After close each route delivers nothing of its own accord (ADR 0013), so it keeps no flag. It
// serves news requests through the route that opens them (ADR 0044).
export class WakeRoutes implements Notifier, NewsRequests {
  constructor(private readonly routes: readonly WakeRoute[]) {}

  notify(agent: AgentName): void {
    this.routes.find((route) => route.reaches(agent))?.notify(agent);
  }

  serves(): boolean {
    return this.routes.some((route) => route.open !== undefined);
  }

  open(agent: AgentName, abort: AbortSignal): Promise<NewsRequestEnd> {
    const opening = this.routes.find((route) => route.open !== undefined);
    if (opening?.open === undefined) {
      throw new Error('No bound wake route serves news requests');
    }
    return opening.open(agent, abort);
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

  forget(agent: AgentName): void {
    for (const route of this.routes) {
      route.forget(agent);
    }
  }

  close(): void {
    for (const route of this.routes) {
      route.close();
    }
  }
}
