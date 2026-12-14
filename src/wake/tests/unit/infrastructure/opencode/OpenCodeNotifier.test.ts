import { describe, expect, it, spyOn } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import {
  type OpenCodeClient,
  type OpenCodeService,
  OpenCodeSessionNotFound,
  type OpenCodeWatch,
} from '@/wake/infrastructure/adapters/opencode/OpenCodeClient';
import { OpenCodeHints } from '@/wake/infrastructure/adapters/opencode/OpenCodeHints';
import { OpenCodeNotifier } from '@/wake/infrastructure/adapters/opencode/OpenCodeNotifier';
import type { NewsCount } from '@/wake/infrastructure/NewsCount';

const builder = AgentName.create('builder');
const coordinator = AgentName.create('coordinator');
const session = 'ses_builder';
const pointer = '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>';

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
    await Bun.sleep(1);
  }
};

// Lets every promise already settled run its handlers, without waiting on a clock.
const flushMicrotasks = async () => {
  for (let turn = 0; turn < 20; turn++) {
    await Promise.resolve();
  }
};

const toolCall = (sessionId: string) => ({ 'ai.opencode/sessionID': sessionId });

const hintsWith = (entries: Record<string, string>) => {
  const hints = new OpenCodeHints();
  for (const [agent, id] of Object.entries(entries)) {
    hints.record(agent, toolCall(id));
  }
  return hints;
};

type Failures = Partial<Record<'service' | 'active' | 'waits' | 'prompt', Error | undefined>>;

// An OpenCode service whose sessions' state the test sets, and whose event streams the test drives.
// Every call is written to one ordered list, the news count included.
const drivenOpenCode = () => {
  const service: OpenCodeService = { url: new URL('http://127.0.0.1:4096'), authorization: 'x' };
  const openCode = {
    active: new Set<string>(),
    // Whether a permission request or a form of the session waits on a person.
    waiting: false,
    failures: {} as Failures,
    calls: [] as string[],
    prompts: [] as { session: string; text: string }[],
    watches: [] as (OpenCodeWatch & { open: boolean })[],
    closed: false,
    // A prompt held until the test releases it, to stop the notifier while it is in flight.
    promptHeld: undefined as PromiseWithResolvers<void> | undefined,
  };
  const call = async (name: keyof Failures) => {
    openCode.calls.push(name);
    const failure = openCode.failures[name];
    if (failure) {
      throw failure;
    }
  };
  const client: OpenCodeClient = {
    service: async () => {
      await call('service');
      return service;
    },
    activeSessions: async () => {
      await call('active');
      return new Set(openCode.active);
    },
    waitsOnPerson: async () => {
      await call('waits');
      return openCode.waiting;
    },
    prompt: async (_service, target, text) => {
      await call('prompt');
      await openCode.promptHeld?.promise;
      openCode.prompts.push({ session: target, text });
    },
    watch: (_service, callbacks) => {
      const watch = { ...callbacks, open: true };
      openCode.watches.push(watch);
      return () => {
        watch.open = false;
      };
    },
    close: () => {
      openCode.closed = true;
      openCode.promptHeld?.reject(new Error('the client is closed'));
    },
  };
  return { openCode, client };
};

const notifierOver = (
  client: OpenCodeClient,
  options: {
    hints?: OpenCodeHints;
    count?: () => NewsCount;
    calls?: string[];
    lines?: string[];
    debug?: string[];
    // Records each wait before a reopen, which runs at once unless a schedule of the test's own
    // holds it.
    delays?: number[];
    schedule?: (step: () => void, waitMs: number) => () => void;
    now?: () => number;
  } = {},
) =>
  new OpenCodeNotifier(
    options.hints ?? hintsWith({ builder: session }),
    client,
    async () => {
      options.calls?.push('count');
      return options.count?.() ?? { unread: 1, other: 0 };
    },
    {
      log: (line) => {
        options.lines?.push(line);
      },
      debug: (line) => {
        options.debug?.push(line);
      },
      schedule:
        options.schedule ??
        ((step, waitMs) => {
          options.delays?.push(waitMs);
          const timer = setTimeout(step, 0);
          return () => clearTimeout(timer);
        }),
      ...(options.now === undefined ? {} : { now: options.now }),
    },
  );

// A schedule that only records its steps, for the test to run by hand.
const heldSchedule = () => {
  const scheduled: { step: () => void; waitMs: number; cancelled: boolean }[] = [];
  const schedule = (step: () => void, waitMs: number) => {
    const entry = { step, waitMs, cancelled: false };
    scheduled.push(entry);
    return () => {
      entry.cancelled = true;
    };
  };
  return { scheduled, schedule };
};

const openWatches = (watches: { open: boolean }[]) => watches.filter((watch) => watch.open);

describe('The OpenCode notifier', () => {
  it('posts one pointer to an idle session, reading the count after every check', async () => {
    const { openCode, client } = drivenOpenCode();
    const notifier = notifierOver(client, { calls: openCode.calls });

    await notifier.deliver(builder);

    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
    expect(openCode.calls).toEqual(['service', 'active', 'waits', 'count', 'prompt']);
  });
  it('posts nothing to a running session, and posts the pointer when its turn ends', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);

    await notifier.deliver(builder);
    const before = [...openCode.prompts];
    await openCode.watches[0]?.onSubscribed();
    await settle(() => openCode.calls.filter((name) => name === 'active').length === 2);
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    expect(before).toEqual([]);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('posts nothing while a permission is pending, and checks again when the turn ends', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.waiting = true;
    const notifier = notifierOver(client);

    await notifier.deliver(builder);
    const before = [...openCode.prompts];
    openCode.waiting = false;
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    expect(before).toEqual([]);
    expect(openWatches(openCode.watches)).toHaveLength(0);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('posts nothing while a form is pending, and checks again when the turn ends', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.waiting = true;
    const notifier = notifierOver(client);

    await notifier.deliver(builder);
    const before = [...openCode.prompts];
    openCode.waiting = false;
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    expect(before).toEqual([]);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('keeps an agent pending that is blocked when its busy turn ends, until the next end', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);

    await notifier.deliver(builder);
    openCode.active.clear();
    openCode.waiting = true;
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.calls.filter((name) => name === 'waits').length === 1);
    await settle(() => openCode.calls.length > 6);
    const afterFirstEnd = [...openCode.prompts];
    openCode.waiting = false;
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    expect(afterFirstEnd).toEqual([]);
    expect(openCode.watches).toHaveLength(1);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('posts nothing and forgets an agent whose news a wait took during its busy turn', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    let count = { unread: 1, other: 0 };
    const notifier = notifierOver(client, { count: () => count });

    await notifier.deliver(builder);
    openCode.active.clear();
    count = { unread: 0, other: 0 };
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openWatches(openCode.watches).length === 0);
    await openCode.watches[0]?.onTurnEnd(session);

    expect(openCode.prompts).toEqual([]);
    expect(openWatches(openCode.watches)).toHaveLength(0);
  });
  it('posts, opens and logs nothing when the count is zero at an idle check', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    const notifier = notifierOver(client, { count: () => ({ unread: 0, other: 0 }), lines });

    await notifier.deliver(builder);

    expect(openCode.prompts).toEqual([]);
    expect(openCode.watches).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('opens a new stream a moment after one ends while an agent is pending, and checks again', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);
    await notifier.deliver(builder);
    await openCode.watches[0]?.onSubscribed();
    await settle(() => openCode.calls.filter((name) => name === 'active').length === 2);

    openCode.active.clear();
    openCode.watches[0]?.onEnd(true, 'the stream closed');
    await settle(() => openCode.watches.length === 2);
    await openCode.watches[1]?.onSubscribed();
    await settle(() => openCode.prompts.length > 0);

    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('opens the stream again after one that ended before it subscribed, logging the cause once', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines });
    await notifier.deliver(builder);

    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 2);
    openCode.active.clear();
    await openCode.watches[1]?.onSubscribed();

    expect(lines).toEqual(['opencode wake for builder failed: connection refused']);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('waits longer before each reopen while the service stays away, up to its cap', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    const delays: number[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines, delays });
    await notifier.deliver(builder);
    openCode.failures.service = new Error('opencode service file not found');

    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => delays.length === 7);
    notifier.close();

    expect(delays.slice(0, 7)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(openCode.watches).toHaveLength(1);
    expect(lines).toEqual([
      'opencode wake for builder failed: connection refused',
      'opencode wake for builder failed: opencode service file not found',
    ]);
  });
  it('keeps doubling its wait while each reopened stream drops soon after it subscribes', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { delays, now: () => 0 });
    await notifier.deliver(builder);

    for (let cycle = 0; cycle < 3; cycle++) {
      const stream = openCode.watches.at(-1);
      await stream?.onSubscribed();
      stream?.onEnd(true, 'the stream closed');
      await settle(() => openCode.watches.length === cycle + 2);
    }
    notifier.close();

    expect(delays).toEqual([1000, 2000, 4000]);
  });
  it('waits the shortest time again once a stream has stayed up for the cap', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    let now = 0;
    openCode.active.add(session);
    const notifier = notifierOver(client, { delays, now: () => now });
    await notifier.deliver(builder);

    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 2);
    await openCode.watches[1]?.onSubscribed();
    now = 30_000;
    openCode.watches[1]?.onEnd(true, 'the stream closed');
    await settle(() => openCode.watches.length === 3);
    notifier.close();

    expect(delays).toEqual([1000, 1000]);
  });
  it('opens no stream when nobody is pending by the time the reopen runs', async () => {
    const { openCode, client } = drivenOpenCode();
    const held = heldSchedule();
    const hints = hintsWith({ builder: session });
    openCode.active.add(session);
    const notifier = notifierOver(client, { hints, schedule: held.schedule });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(true, 'the stream closed');
    hints.record('builder', {});
    await notifier.deliver(builder);
    const callsBefore = openCode.calls.length;

    for (const { step } of held.scheduled) {
      step();
    }
    await flushMicrotasks();

    expect([openCode.watches.length, openCode.calls.length]).toEqual([1, callsBefore]);
  });
  it('schedules no reopen when the stop comes during a reopen whose service call then fails', async () => {
    const { openCode, client } = drivenOpenCode();
    const held = heldSchedule();
    openCode.active.add(session);
    const notifier = notifierOver(client, { schedule: held.schedule });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(true, 'the stream closed');
    const service = Promise.withResolvers<OpenCodeService>();
    client.service = () => service.promise;

    held.scheduled[0]?.step();
    notifier.close();
    service.reject(new Error('opencode GET /api/info: the client is closed'));
    await flushMicrotasks();

    expect(held.scheduled.map((entry) => entry.cancelled)).toEqual([true]);
  });
  it('opens no stream again once nobody is pending', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    openCode.active.add(session);
    const hints = hintsWith({ builder: session });
    const notifier = notifierOver(client, { hints, delays });
    await notifier.deliver(builder);
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);

    openCode.watches[0]?.onEnd(true, 'the stream closed');

    expect([delays, openCode.watches.length, openCode.calls.at(-1)]).toEqual([[], 1, 'prompt']);
  });
  it('cancels every scheduled reopen at the stop, even one scheduled twice before it', async () => {
    const { openCode, client } = drivenOpenCode();
    const scheduled: { step: () => void; cancelled: boolean }[] = [];
    openCode.active.add(session);
    const notifier = new OpenCodeNotifier(
      hintsWith({ builder: session }),
      client,
      async () => ({ unread: 1, other: 0 }),
      {
        schedule: (step) => {
          const entry = { step, cancelled: false };
          scheduled.push(entry);
          return () => {
            entry.cancelled = true;
          };
        },
      },
    );
    await notifier.deliver(builder);

    openCode.watches[0]?.onEnd(true, 'the stream closed');
    openCode.watches[0]?.onEnd(true, 'the stream closed');
    notifier.close();
    for (const { step } of scheduled) {
      step();
    }

    expect(scheduled.map((entry) => entry.cancelled)).toEqual([true, true]);
    expect([openCode.watches.length, openCode.calls.filter((name) => name === 'service')]).toEqual([
      1,
      ['service'],
    ]);
  });
  it('posts the pointer at the subscription when the turn ended before it', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);

    await notifier.deliver(builder);
    openCode.active.clear();
    await openCode.watches[0]?.onSubscribed();
    await settle(() => openCode.prompts.length > 0);

    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
    expect(openWatches(openCode.watches)).toHaveLength(0);
  });
  it('checks again when a turn ends while the check that found it running is in flight', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);
    await notifier.deliver(builder);
    const activeSessions = client.activeSessions;
    client.activeSessions = async (service) => {
      const running = await activeSessions(service);
      client.activeSessions = activeSessions;
      openCode.active.clear();
      void openCode.watches[0]?.onTurnEnd(session);
      return running;
    };

    await openCode.watches[0]?.onSubscribed();
    await settle(() => openCode.prompts.length > 0);

    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('posts nothing more after its pointer, whatever the session reports', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines });
    await notifier.deliver(builder);
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    for (const report of [true, false, true]) {
      openCode.active[report ? 'add' : 'delete'](session);
      await openCode.watches[0]?.onTurnEnd(session);
      await openCode.watches[0]?.onSubscribed();
    }
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);

    expect(openCode.prompts).toHaveLength(1);
    expect(lines).toEqual([]);
  });
  it('posts one pointer for several news during one turn, counting them all', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    let unread = 0;
    const notifier = notifierOver(client, { count: () => ({ unread, other: 0 }) });

    for (let news = 0; news < 3; news++) {
      unread++;
      await notifier.deliver(builder);
    }
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    expect(openCode.watches).toHaveLength(1);
    expect(openCode.prompts).toEqual([
      { session, text: '<ripple>3 new messages for builder. Call the ripple wait tool.</ripple>' },
    ]);
  });
  it('wakes nobody at the end of another session’s turn', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    const debug: string[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines, debug });
    await notifier.deliver(builder);
    const callsBefore = openCode.calls.length;
    const debugBefore = debug.length;

    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd('ses_other');

    expect(openCode.calls).toHaveLength(callsBefore);
    expect(openCode.prompts).toEqual([]);
    expect(openWatches(openCode.watches)).toHaveLength(1);
    expect([lines, debug.length]).toEqual([[], debugBefore]);
  });
  it('drops a pending agent whose hint was cleared or moved to another session', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session).add('ses_coordinator');
    const lines: string[] = [];
    const notifier = notifierOver(client, { hints, lines });
    await notifier.deliver(builder);
    await notifier.deliver(coordinator);

    hints.record('builder', {});
    hints.record('coordinator', toolCall('ses_elsewhere'));
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);
    await openCode.watches[0]?.onTurnEnd('ses_coordinator');

    expect(openCode.prompts).toEqual([]);
    expect(openWatches(openCode.watches)).toHaveLength(0);
    expect(lines).toEqual([]);
    expect(openCode.calls.filter((name) => name === 'service')).toHaveLength(2);
  });
  it('logs a refused password once over several news', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.failures.active = new Error('opencode GET /api/session/active: HTTP 401');
    const notifier = notifierOver(client, { lines });

    await notifier.deliver(builder);
    await notifier.deliver(builder);
    await notifier.deliver(builder);

    expect(lines).toEqual([
      'opencode wake for builder failed: opencode GET /api/session/active: HTTP 401',
    ]);
    expect(openCode.prompts).toEqual([]);
  });
  it('logs the same failure again after a success in between', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    const refused = new Error('opencode GET /api/session/active: HTTP 401');
    const notifier = notifierOver(client, { lines });

    openCode.failures.active = refused;
    await notifier.deliver(builder);
    openCode.failures.active = undefined;
    await notifier.deliver(builder);
    openCode.failures.active = refused;
    await notifier.deliver(builder);

    expect(lines).toEqual([
      'opencode wake for builder failed: opencode GET /api/session/active: HTTP 401',
      'opencode wake for builder failed: opencode GET /api/session/active: HTTP 401',
    ]);
  });
  it('logs a failure of the check at the subscription once per pending agent', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.active.add(session).add('ses_coordinator');
    const notifier = notifierOver(client, { hints, lines });
    await notifier.deliver(builder);
    await notifier.deliver(coordinator);

    openCode.failures.active = new Error('opencode GET /api/session/active: HTTP 500');
    await openCode.watches[0]?.onSubscribed();
    await settle(() => lines.length === 2);
    await openCode.watches[0]?.onSubscribed();

    expect(lines.toSorted()).toEqual([
      'opencode wake for builder failed: opencode GET /api/session/active: HTTP 500',
      'opencode wake for coordinator failed: opencode GET /api/session/active: HTTP 500',
    ]);
  });
  it('counts, posts and logs nothing once stopped, whatever arrives after', async () => {
    const { openCode, client } = drivenOpenCode();
    const calls: string[] = [];
    const lines: string[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { calls, lines });
    await notifier.deliver(builder);

    notifier.close();
    openCode.active.clear();
    openCode.failures.service = new Error('refused');
    await notifier.deliver(builder);
    await openCode.watches[0]?.onSubscribed();
    await openCode.watches[0]?.onTurnEnd(session);
    openCode.watches[0]?.onEnd(true, 'the client is closed');

    expect(openCode.calls.filter((name) => name === 'service')).toEqual(['service']);
    expect(openCode.closed).toBe(true);
    expect(openWatches(openCode.watches)).toHaveLength(0);
    expect(openCode.watches).toHaveLength(1);
    expect(calls).toEqual([]);
    expect(openCode.prompts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('counts and logs nothing when a check settles after the stop', async () => {
    const { openCode, client } = drivenOpenCode();
    const calls: string[] = [];
    const lines: string[] = [];
    const held = Promise.withResolvers<ReadonlySet<string>>();
    client.activeSessions = () => held.promise;
    const notifier = notifierOver(client, { calls, lines });

    const delivery = notifier.deliver(builder);
    await settle(() => openCode.calls.includes('service'));
    notifier.close();
    held.resolve(new Set());
    await delivery;

    expect(calls).toEqual([]);
    expect(openCode.prompts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('posts nothing when the stop comes while news is being counted', async () => {
    const { openCode, client } = drivenOpenCode();
    const counted = Promise.withResolvers<NewsCount>();
    const lines: string[] = [];
    const debug: string[] = [];
    let counting = false;
    const notifier = new OpenCodeNotifier(
      hintsWith({ builder: session }),
      client,
      () => {
        counting = true;
        return counted.promise;
      },
      {
        log: (line) => {
          lines.push(line);
        },
        debug: (line) => {
          debug.push(line);
        },
      },
    );

    const delivery = notifier.deliver(builder);
    await settle(() => counting);
    notifier.close();
    counted.resolve({ unread: 1, other: 0 });
    await delivery;

    expect(openCode.calls).not.toContain('prompt');
    expect([lines, debug]).toEqual([[], []]);
  });
  it('aborts a pointer in flight at the stop, and logs nothing', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.promptHeld = Promise.withResolvers<void>();
    const notifier = notifierOver(client, { lines });

    const delivery = notifier.deliver(builder);
    await settle(() => openCode.calls.includes('prompt'));
    notifier.close();
    await delivery;

    expect(openCode.prompts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('closes the stream once no agent is pending', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);
    await notifier.deliver(builder);
    const openWhilePending = openWatches(openCode.watches).length;

    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);
    await settle(() => openCode.prompts.length > 0);

    expect(openWhilePending).toBe(1);
    expect(openWatches(openCode.watches)).toHaveLength(0);
  });
  it('reaches an agent whose latest tool call named a session, and no other', () => {
    const { client } = drivenOpenCode();
    const notifier = notifierOver(client, { hints: new OpenCodeHints() });

    notifier.recordToolCall('builder', toolCall(session));
    notifier.recordHint('coordinator', new Headers({ 'Ripple-Herdr-Pane': 'w1:p1' }));

    expect([notifier.reaches(builder), notifier.reaches(coordinator)]).toEqual([true, false]);
  });
  it('keeps the hint when a request reports headers, since only tool calls carry the session', () => {
    const { client } = drivenOpenCode();
    const notifier = notifierOver(client, { hints: new OpenCodeHints() });
    notifier.recordToolCall('builder', toolCall(session));

    notifier.recordHint('builder', new Headers());

    expect(notifier.reaches(builder)).toBe(true);
  });

  describe('says at debug level why it posted nothing', () => {
    it('when the session is running, until its turn ends', async () => {
      const { openCode, client } = drivenOpenCode();
      const debug: string[] = [];
      openCode.active.add(session);
      const notifier = notifierOver(client, { debug });

      await notifier.deliver(builder);

      expect(debug).toEqual(['opencode wake for builder deferred: session ses_builder is running']);
    });
    it('when a permission or a form waits on a person', async () => {
      const { openCode, client } = drivenOpenCode();
      const debug: string[] = [];
      openCode.waiting = true;
      const notifier = notifierOver(client, { debug });

      await notifier.deliver(builder);

      expect(debug).toEqual([
        'opencode wake for builder deferred: session ses_builder waits on a person',
      ]);
    });
    it('when nothing is unread', async () => {
      const { openCode, client } = drivenOpenCode();
      const debug: string[] = [];
      const notifier = notifierOver(client, { count: () => ({ unread: 0, other: 0 }), debug });

      await notifier.deliver(builder);

      expect([debug, openCode.prompts]).toEqual([
        ['opencode wake for builder skipped: no unread news'],
        [],
      ]);
    });
    it('when the agent left its session while its wake was pending', async () => {
      const hints = hintsWith({ builder: session });
      const { openCode, client } = drivenOpenCode();
      const debug: string[] = [];
      openCode.active.add(session);
      const notifier = notifierOver(client, { hints, debug });
      await notifier.deliver(builder);
      hints.record('builder', {});

      await openCode.watches[0]?.onTurnEnd(session);

      expect(debug.at(-1)).toBe('opencode wake for builder dropped: it left its session');
    });
    it('and says nothing once closed', async () => {
      const { client } = drivenOpenCode();
      const debug: string[] = [];
      const counted = Promise.withResolvers<NewsCount>();
      let counting = false;
      const count = () => {
        counting = true;
        return counted.promise;
      };
      const notifier = new OpenCodeNotifier(hintsWith({ builder: session }), client, count, {
        debug: (line) => {
          debug.push(line);
        },
      });

      const delivery = notifier.deliver(builder);
      await settle(() => counting);
      notifier.close();
      counted.resolve({ unread: 0, other: 0 });
      await delivery;

      expect(debug).toEqual([]);
    });
    it('and says nothing when it posted', async () => {
      const { openCode, client } = drivenOpenCode();
      const debug: string[] = [];
      const notifier = notifierOver(client, { debug });

      await notifier.deliver(builder);

      expect([debug, openCode.prompts.length]).toEqual([[], 1]);
    });
  });

  // One check in flight per agent (the notifier's invariant): what a check found, crossed with what
  // arrived while it was in flight, gives how many checks reached the service and how many
  // pointers went out.
  describe('runs one check per agent at a time', () => {
    type Found =
      | 'posted'
      | 'no news'
      | 'running'
      | 'waits on a person'
      | 'failed'
      | 'failed at the post'
      | 'running, its hint cleared';
    type Arrival = 'nothing' | 'news' | 'its turn end' | 'another turn end' | 'a subscription';
    const arrivals: Arrival[] = [
      'nothing',
      'news',
      'its turn end',
      'another turn end',
      'a subscription',
    ];
    // [checks, pointers] for each arrival, in the order above.
    const expected: Record<Found, [number, number][]> = {
      posted: [
        [1, 1],
        [2, 2],
        [1, 1],
        [1, 1],
        [1, 1],
      ],
      'no news': [
        [1, 0],
        [2, 0],
        [1, 0],
        [1, 0],
        [1, 0],
      ],
      running: [
        [1, 0],
        [2, 0],
        [2, 0],
        [1, 0],
        [2, 0],
      ],
      'waits on a person': [
        [1, 0],
        [2, 0],
        [2, 0],
        [1, 0],
        [2, 0],
      ],
      failed: [
        [1, 0],
        [2, 0],
        [2, 0],
        [1, 0],
        [2, 0],
      ],
      'failed at the post': [
        [1, 0],
        [2, 0],
        [1, 0],
        [1, 0],
        [1, 0],
      ],
      'running, its hint cleared': [
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
      ],
    };
    const rows = (Object.keys(expected) as Found[]).flatMap((found) =>
      arrivals.map((arrival, index) => {
        const counts = expected[found][index];
        if (counts === undefined) {
          throw new Error(`no expected counts for ${found} with ${arrival}`);
        }
        return [found, arrival, ...counts] as const;
      }),
    );

    it.each(rows)(
      'a check that found %s, with %s during it: %i checks, %i pointers',
      async (found, arrival, checks, pointers) => {
        const hints = hintsWith({ builder: session });
        const { openCode, client } = drivenOpenCode();
        let count = { unread: 1, other: 0 };
        openCode.active.add(session);
        const notifier = notifierOver(client, {
          hints,
          count: () => count,
          schedule: heldSchedule().schedule,
        });
        await notifier.deliver(builder);
        const callsBefore = openCode.calls.length;
        const gate = Promise.withResolvers<void>();
        let held = false;
        const activeSessions = client.activeSessions;
        client.activeSessions = async (service) => {
          if (!held) {
            held = true;
            await gate.promise;
          }
          return activeSessions(service);
        };

        const measured = notifier.deliver(builder);
        await settle(() => held);
        openCode.active.clear();
        const produce: Record<Found, () => void> = {
          posted: () => {},
          'no news': () => {
            count = { unread: 0, other: 0 };
          },
          running: () => openCode.active.add(session),
          'waits on a person': () => {
            openCode.waiting = true;
          },
          failed: () => {
            openCode.failures.active = new Error('opencode GET /api/session/active: HTTP 500');
          },
          'failed at the post': () => {
            openCode.failures.prompt = new Error(
              'opencode POST /api/session/ses_builder/prompt: HTTP 500',
            );
          },
          'running, its hint cleared': () => {
            openCode.active.add(session);
            hints.record('builder', {});
          },
        };
        produce[found]();
        const during = {
          nothing: () => Promise.resolve(),
          news: () => notifier.deliver(builder),
          'its turn end': () => openCode.watches[0]?.onTurnEnd(session),
          'another turn end': () => openCode.watches[0]?.onTurnEnd('ses_other'),
          'a subscription': () => openCode.watches[0]?.onSubscribed(),
        }[arrival]();
        gate.resolve();
        await Promise.all([measured, during]);

        const after = openCode.calls.slice(callsBefore);
        expect([
          after.filter((name) => name === 'service').length,
          openCode.prompts.length,
        ]).toEqual([checks, pointers]);
        const endState = [openWatches(openCode.watches).length, notifier.reaches(builder)];
        expect(found === 'running, its hint cleared' ? endState : [0, false]).toEqual([0, false]);
      },
    );
  });
  it('keeps an agent pending through a failed check, and posts at the next end of its turn', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines });
    await notifier.deliver(builder);
    openCode.failures.active = new Error(
      'opencode GET /api/session/active: no answer within 5000 ms',
    );

    await openCode.watches[0]?.onSubscribed();
    openCode.failures.active = undefined;
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd(session);

    expect(lines).toEqual([
      'opencode wake for builder failed: opencode GET /api/session/active: no answer within 5000 ms',
    ]);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });
  it('posts a pointer for news that is only an untold abandonment', async () => {
    const { openCode, client } = drivenOpenCode();
    const notifier = notifierOver(client, { count: () => ({ unread: 0, other: 1 }) });

    await notifier.deliver(builder);

    expect(openCode.prompts).toEqual([
      { session, text: '<ripple>news for builder. Call the ripple wait tool.</ripple>' },
    ]);
  });
  it('posts one pointer for two ends of the same turn that arrive together', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);
    await notifier.deliver(builder);

    openCode.active.clear();
    await Promise.all([
      openCode.watches[0]?.onTurnEnd(session),
      openCode.watches[0]?.onTurnEnd(session),
    ]);

    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
  });

  it('checks again a first check that a subscription arrived during, when the turn ended unseen', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session).add('ses_coordinator');
    const notifier = notifierOver(client, { hints });
    await notifier.deliver(builder);
    const activeSessions = client.activeSessions;
    client.activeSessions = async (service) => {
      const running = await activeSessions(service);
      client.activeSessions = activeSessions;
      openCode.active.delete('ses_coordinator');
      void openCode.watches[0]?.onSubscribed();
      return running;
    };

    await notifier.deliver(coordinator);
    await settle(() => openCode.prompts.length > 0);

    expect(openCode.prompts.map((prompt) => prompt.session)).toEqual(['ses_coordinator']);
  });
  it('checks again a first check that its turn end arrived during', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session).add('ses_coordinator');
    const notifier = notifierOver(client, { hints });
    await notifier.deliver(builder);
    await openCode.watches[0]?.onSubscribed();
    const activeSessions = client.activeSessions;
    client.activeSessions = async (service) => {
      const running = await activeSessions(service);
      client.activeSessions = activeSessions;
      openCode.active.delete('ses_coordinator');
      void openCode.watches[0]?.onTurnEnd('ses_coordinator');
      return running;
    };

    await notifier.deliver(coordinator);
    await settle(() => openCode.prompts.length > 0);

    expect(openCode.prompts.map((prompt) => prompt.session)).toEqual(['ses_coordinator']);
  });
  it('subscribes again after a failed check of a pending agent, and posts at the subscription', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines });
    await notifier.deliver(builder);
    await openCode.watches[0]?.onSubscribed();

    openCode.active.clear();
    openCode.failures.active = new Error(
      'opencode GET /api/session/active: no answer within 5000 ms',
    );
    await openCode.watches[0]?.onTurnEnd(session);
    openCode.failures.active = undefined;
    await settle(() => openCode.watches.length === 2);
    await openCode.watches[1]?.onSubscribed();

    expect(openCode.watches[0]?.open).toBe(false);
    expect(openCode.prompts).toEqual([{ session, text: pointer }]);
    expect(lines).toEqual([
      'opencode wake for builder failed: opencode GET /api/session/active: no answer within 5000 ms',
    ]);
  });
  it('drops an agent whose post fails after the idle check, and checks it no more', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    const delays: number[] = [];
    openCode.active.add(session);
    const notifier = notifierOver(client, { lines, delays });
    await notifier.deliver(builder);
    await openCode.watches[0]?.onSubscribed();

    openCode.active.clear();
    openCode.failures.prompt = new Error('opencode POST /api/session/ses_builder/prompt: HTTP 500');
    await openCode.watches[0]?.onTurnEnd(session);
    openCode.failures.prompt = undefined;
    await openCode.watches[0]?.onSubscribed();

    expect([openCode.prompts, openWatches(openCode.watches).length, delays]).toEqual([[], 0, []]);
    expect(lines).toEqual([
      'opencode wake for builder failed: opencode POST /api/session/ses_builder/prompt: HTTP 500',
    ]);
  });
  it('forgets a pending agent whose news arrives once its hint is gone, closing the stream', async () => {
    const hints = hintsWith({ builder: session });
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client, { hints });
    await notifier.deliver(builder);
    const callsBefore = openCode.calls.length;

    hints.record('builder', {});
    await notifier.deliver(builder);

    expect([openWatches(openCode.watches).length, notifier.reaches(builder)]).toEqual([0, false]);
    expect(openCode.calls).toHaveLength(callsBefore);
  });

  it('opens no stream while a reopen is scheduled, though another pending agent defers', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    const held = heldSchedule();
    openCode.active.add(session).add('ses_coordinator');
    const notifier = notifierOver(client, { hints, schedule: held.schedule });
    await notifier.deliver(builder);
    await notifier.deliver(coordinator);
    openCode.active.clear();
    // The builder's permission call always fails; the coordinator has a form pending, which takes
    // one call more to find, so the builder's check fails first.
    client.waitsOnPerson = async (_service, target) => {
      if (target === session) {
        throw new Error('opencode GET /api/session/ses_builder/permission: HTTP 404');
      }
      await flushMicrotasks();
      return true;
    };

    await openCode.watches[0]?.onSubscribed();
    const watchesBeforeStep = openCode.watches.length;
    held.scheduled.at(-1)?.step();
    await settle(() => openCode.watches.length === 2);
    await openCode.watches[1]?.onSubscribed();
    notifier.close();

    expect(watchesBeforeStep).toBe(1);
    expect(openCode.watches).toHaveLength(2);
    expect(held.scheduled.map((entry) => entry.waitMs)).toEqual([1000, 2000]);
  });
  it('keeps the stream open when a check fails for an agent that is not pending', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    const held = heldSchedule();
    openCode.active.add(session);
    const notifier = notifierOver(client, { hints, schedule: held.schedule });
    await notifier.deliver(builder);
    await openCode.watches[0]?.onSubscribed();
    client.waitsOnPerson = async () => {
      throw new Error('opencode GET /api/session/ses_coordinator/permission: HTTP 500');
    };

    await notifier.deliver(coordinator);

    expect([openCode.watches[0]?.open, held.scheduled]).toEqual([true, []]);
  });
  it('waits the shortest time before the first reopen once nobody was pending in between', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    openCode.active.add(session);
    const notifier = notifierOver(client, { hints, delays });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 2);
    openCode.watches[1]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 3);
    openCode.active.clear();
    await openCode.watches[2]?.onSubscribed();

    openCode.active.add('ses_coordinator');
    await notifier.deliver(coordinator);
    openCode.watches[3]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 5);
    notifier.close();

    expect(openCode.prompts.map((prompt) => prompt.session)).toEqual([session]);
    expect(delays).toEqual([1000, 2000, 1000]);
  });

  it('waits the shortest time again when a failed check ends a stream that stayed up for the cap', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    let now = 0;
    openCode.active.add(session);
    const notifier = notifierOver(client, { delays, now: () => now });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 2);
    await openCode.watches[1]?.onSubscribed();

    now = 30_000;
    openCode.failures.active = new Error('opencode GET /api/session/active: HTTP 500');
    await openCode.watches[1]?.onTurnEnd(session);
    await settle(() => openCode.watches.length === 3);
    notifier.close();

    expect(delays).toEqual([1000, 1000]);
  });

  it('logs a post that keeps failing once over several news', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    openCode.failures.prompt = new Error('opencode POST /api/session/ses_builder/prompt: HTTP 500');
    const notifier = notifierOver(client, { lines });

    await notifier.deliver(builder);
    await notifier.deliver(builder);

    expect(lines).toEqual([
      'opencode wake for builder failed: opencode POST /api/session/ses_builder/prompt: HTTP 500',
    ]);
  });
  it('drops an agent whose hint moved to another session while its check found it running', async () => {
    const hints = hintsWith({ builder: session });
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const activeSessions = client.activeSessions;
    client.activeSessions = async (service) => {
      hints.record('builder', toolCall('ses_elsewhere'));
      return activeSessions(service);
    };
    const notifier = notifierOver(client, { hints });

    await notifier.deliver(builder);

    expect([openCode.watches.length, notifier.reaches(builder)]).toEqual([0, true]);
  });

  it('keeps doubling while each stream drops before the cap, however late it subscribed', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    let now = 20_000;
    openCode.active.add(session);
    const notifier = notifierOver(client, { delays, now: () => now });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 2);

    await openCode.watches[1]?.onSubscribed();
    now = 30_000;
    openCode.watches[1]?.onEnd(true, 'the stream closed');
    await settle(() => openCode.watches.length === 3);
    notifier.close();

    expect(delays).toEqual([1000, 2000]);
  });
  it('checks no agent at a subscription once its hint has moved to another session', async () => {
    const hints = hintsWith({ builder: session });
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client, { hints });
    await notifier.deliver(builder);
    hints.record('builder', toolCall('ses_elsewhere'));
    openCode.active.clear();

    await openCode.watches[0]?.onSubscribed();

    expect(openCode.prompts).toEqual([]);
  });
  it('checks a pending agent once at a subscription', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = notifierOver(client);
    await notifier.deliver(builder);
    const callsBefore = openCode.calls.length;

    await openCode.watches[0]?.onSubscribed();

    expect(openCode.calls.slice(callsBefore).filter((name) => name === 'service')).toHaveLength(1);
  });

  it('clears its own reopen timer at the stop, so no timer outlives it', async () => {
    const { openCode, client } = drivenOpenCode();
    openCode.active.add(session);
    const notifier = new OpenCodeNotifier(
      hintsWith({ builder: session }),
      client,
      async () => ({ unread: 1, other: 0 }),
      { log: () => {} },
    );
    await notifier.deliver(builder);

    const arming = spyOn(globalThis, 'setTimeout');
    openCode.watches[0]?.onEnd(true, 'the stream closed');
    const armed: unknown[] = arming.mock.results.map(({ value }) => value);
    arming.mockRestore();
    const clearing = spyOn(globalThis, 'clearTimeout');
    notifier.close();
    const cleared: unknown[] = clearing.mock.calls.map(([timer]) => timer);
    clearing.mockRestore();

    expect(armed).toHaveLength(1);
    expect(armed.filter((timer) => !cleared.includes(timer))).toEqual([]);
  });
  it('reads its own clock to start the wait again once a stream stayed up for the cap', async () => {
    const { openCode, client } = drivenOpenCode();
    const delays: number[] = [];
    let now = 0;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    openCode.active.add(session);
    const notifier = notifierOver(client, { delays });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(false, 'connection refused');
    await settle(() => openCode.watches.length === 2);
    await openCode.watches[1]?.onSubscribed();

    now = 30_000;
    openCode.watches[1]?.onEnd(true, 'the stream closed');
    await settle(() => openCode.watches.length === 3);
    notifier.close();
    clock.mockRestore();

    expect(delays).toEqual([1000, 1000]);
  });
  it('gives a new pending agent its stream at once, once nobody was pending in between', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    const held = heldSchedule();
    openCode.active.add(session).add('ses_coordinator');
    const notifier = notifierOver(client, { hints, schedule: held.schedule });
    await notifier.deliver(builder);
    openCode.watches[0]?.onEnd(true, 'the stream closed');
    hints.record('builder', {});
    await notifier.deliver(builder);

    await notifier.deliver(coordinator);

    expect([held.scheduled.map((entry) => entry.cancelled), openCode.watches.length]).toEqual([
      [true],
      2,
    ]);
  });
  it('drops a pending agent whose session is not found, logs once, and keeps the others’ stream', async () => {
    const hints = hintsWith({ builder: session, coordinator: 'ses_coordinator' });
    const { openCode, client } = drivenOpenCode();
    const held = heldSchedule();
    const lines: string[] = [];
    openCode.active.add(session).add('ses_coordinator');
    const notifier = notifierOver(client, { hints, lines, schedule: held.schedule });
    await notifier.deliver(builder);
    await notifier.deliver(coordinator);
    const deleted = new OpenCodeSessionNotFound(
      'opencode GET /api/session/ses_builder/permission: session not found',
    );
    client.waitsOnPerson = async (_service, target) => {
      if (target === session) {
        throw deleted;
      }
      return false;
    };
    openCode.active.delete(session);

    await openCode.watches[0]?.onSubscribed();
    await notifier.deliver(builder);
    openCode.active.clear();
    await openCode.watches[0]?.onTurnEnd('ses_coordinator');

    expect(lines).toEqual([`opencode wake for builder failed: ${deleted.message}`]);
    expect([openCode.watches.length, openWatches(openCode.watches).length, held.scheduled]).toEqual(
      [1, 0, []],
    );
    expect(openCode.prompts).toEqual([
      { session: 'ses_coordinator', text: pointer.replace('builder', 'coordinator') },
    ]);
  });
});

// A rotation or a removal of the agent forgets it (Notifier.forget): one operation at the route,
// which NewsService reports for either. One row per state the route can hold for the agent; after
// the forget, news or the end of a turn calls OpenCode, prompts and logs nothing.
describe('The OpenCode notifier forgetting an agent', () => {
  it.each([
    ['nothing', () => new OpenCodeHints(), false],
    ['a session', () => hintsWith({ builder: session }), false],
    ['a pending mark on a busy session', () => hintsWith({ builder: session }), true],
  ])(
    'holding %s, then news or the end of a turn reaches nothing',
    async (_state, hintsOf, busy) => {
      const { openCode, client } = drivenOpenCode();
      const lines: string[] = [];
      if (busy) {
        openCode.active.add(session);
      }
      const notifier = notifierOver(client, { hints: hintsOf(), lines });
      if (busy) {
        await notifier.deliver(builder);
      }
      const callsBefore = openCode.calls.length;

      notifier.forget(builder);
      openCode.active.clear();
      for (const watch of openCode.watches) {
        await watch.onTurnEnd(session);
      }
      await notifier.deliver(builder);
      await flushMicrotasks();

      expect({
        reaches: notifier.reaches(builder),
        calls: openCode.calls.slice(callsBefore),
        prompts: openCode.prompts,
        lines,
      }).toEqual({ reaches: false, calls: [], prompts: [], lines: [] });
    },
  );

  it('reaches the agent again once its next tool call records a session', async () => {
    const { openCode, client } = drivenOpenCode();
    const notifier = notifierOver(client);
    notifier.forget(builder);

    notifier.recordToolCall('builder', toolCall('ses_new'));
    await notifier.deliver(builder);

    expect(openCode.prompts.map(({ session: target }) => target)).toEqual(['ses_new']);
  });

  it('prompts and logs nothing when it forgets the agent while it reads its counts', async () => {
    const { openCode, client } = drivenOpenCode();
    const lines: string[] = [];
    let notifier: OpenCodeNotifier | undefined;
    notifier = notifierOver(client, {
      lines,
      count: () => {
        notifier?.forget(builder);
        return { unread: 1, other: 0 };
      },
    });

    await notifier.deliver(builder);

    expect({ prompts: openCode.prompts, lines }).toEqual({ prompts: [], lines: [] });
  });

  it('prompts nothing into the old session when a newer tool call names another while it reads its counts', async () => {
    const { openCode, client } = drivenOpenCode();
    const debug: string[] = [];
    let notifier: OpenCodeNotifier | undefined;
    notifier = notifierOver(client, {
      debug,
      count: () => {
        notifier?.recordToolCall('builder', toolCall('ses_newer'));
        return { unread: 1, other: 0 };
      },
    });

    await notifier.deliver(builder);

    expect(openCode.prompts.map(({ session: target }) => target)).not.toContain(session);
    expect(debug).toContain(`opencode wake for builder skipped: session ${session} was forgotten`);
  });
});
