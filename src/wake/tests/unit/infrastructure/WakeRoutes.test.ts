import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';
import { WakeRoutes } from '@/wake/infrastructure/WakeRoutes';

const builder = AgentName.create('builder');

// A route that reaches the agents the test names, and records what it was asked.
const route = (reached: string[] = []) => {
  const seen = {
    notified: [] as string[],
    hints: [] as string[],
    toolCalls: [] as string[],
    forgotten: [] as string[],
    closed: 0,
  };
  const wakeRoute: WakeRoute = {
    reaches: (agent) => reached.includes(agent.value),
    notify: (agent) => {
      seen.notified.push(agent.value);
    },
    recordHint: (agentName, headers) => {
      seen.hints.push(`${agentName}:${headers.get('X-Hint') ?? ''}`);
    },
    recordToolCall: (agentName, meta) => {
      seen.toolCalls.push(`${agentName}:${JSON.stringify(meta)}`);
    },
    forget: (agent) => {
      seen.forgotten.push(agent.value);
    },
    close: () => {
      seen.closed++;
    },
  };
  return { wakeRoute, seen };
};

describe('The wake routes', () => {
  it('tells every route to forget an agent, whichever reaches it', () => {
    const reaching = route(['builder']);
    const other = route();
    const routes = new WakeRoutes([reaching.wakeRoute, other.wakeRoute]);

    routes.forget(builder);

    expect([reaching.seen.forgotten, other.seen.forgotten]).toEqual([['builder'], ['builder']]);
    expect([reaching.seen.notified, other.seen.notified]).toEqual([[], []]);
  });

  it('notifies the one route that reaches the agent, once per notify', () => {
    const only = route(['builder']);
    const routes = new WakeRoutes([only.wakeRoute]);

    routes.notify(builder);
    routes.notify(builder);

    expect(only.seen.notified).toEqual(['builder', 'builder']);
  });

  it('notifies only the first route, in wake order, of two that reach the agent', () => {
    const first = route(['builder']);
    const second = route(['builder']);
    const routes = new WakeRoutes([first.wakeRoute, second.wakeRoute]);

    routes.notify(builder);

    expect([first.seen.notified, second.seen.notified]).toEqual([['builder'], []]);
  });

  it('notifies the second route when only it reaches the agent', () => {
    const first = route(['coordinator']);
    const second = route(['builder']);
    const routes = new WakeRoutes([first.wakeRoute, second.wakeRoute]);

    routes.notify(builder);

    expect([first.seen.notified, second.seen.notified]).toEqual([[], ['builder']]);
  });

  it('notifies nothing when no route reaches the agent', () => {
    const first = route();
    const second = route(['coordinator']);
    const routes = new WakeRoutes([first.wakeRoute, second.wakeRoute]);

    routes.notify(builder);

    expect([first.seen.notified, second.seen.notified]).toEqual([[], []]);
  });

  it('does nothing over no route at all', () => {
    const routes = new WakeRoutes([]);

    const using = () => {
      routes.recordHint('builder', new Headers());
      routes.notify(builder);
      routes.close();
    };

    expect(using).not.toThrow();
  });

  it('passes every request to every route', () => {
    const first = route();
    const second = route();
    const routes = new WakeRoutes([first.wakeRoute, second.wakeRoute]);

    routes.recordHint('builder', new Headers({ 'X-Hint': 'w1:p2' }));

    expect([first.seen.hints, second.seen.hints]).toEqual([['builder:w1:p2'], ['builder:w1:p2']]);
  });

  it("passes every tool call's metadata to every route", () => {
    const first = route();
    const second = route();
    const routes = new WakeRoutes([first.wakeRoute, second.wakeRoute]);

    routes.recordToolCall('builder', { 'ai.opencode/sessionID': 'ses_a' });

    expect([first.seen.toolCalls, second.seen.toolCalls]).toEqual([
      ['builder:{"ai.opencode/sessionID":"ses_a"}'],
      ['builder:{"ai.opencode/sessionID":"ses_a"}'],
    ]);
  });

  it('serves news requests through the route that opens them, and through no other', async () => {
    const plain = route(['builder']);
    const opening: WakeRoute = {
      ...route().wakeRoute,
      open: async (agent) => ({ news: { unread: agent.value.length, other: 0 }, replaced: false }),
    };
    const routes = new WakeRoutes([plain.wakeRoute, opening]);

    const end = await routes.open(builder, new AbortController().signal);

    expect([routes.serves(), new WakeRoutes([plain.wakeRoute]).serves(), end]).toEqual([
      true,
      false,
      { news: { unread: 7, other: 0 }, replaced: false },
    ]);
  });

  it('fails to open a news request over no route that serves them', () => {
    const routes = new WakeRoutes([route(['builder']).wakeRoute]);

    expect(() => routes.open(builder, new AbortController().signal)).toThrow(
      'No bound wake route serves news requests',
    );
  });

  it('closes every route', () => {
    const first = route(['builder']);
    const second = route(['builder']);
    const routes = new WakeRoutes([first.wakeRoute, second.wakeRoute]);

    routes.close();

    expect([first.seen.closed, second.seen.closed]).toEqual([1, 1]);
  });
});
