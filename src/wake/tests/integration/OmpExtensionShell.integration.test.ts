import { afterEach, describe, expect, it, jest, spyOn } from 'bun:test';
import { join } from 'node:path';
import ripple, {
  callTool,
  lines,
  type OmpApi,
  type OmpContext,
  realClock,
  scheduleWithTimers,
  startShell,
} from '@/wake/infrastructure/adapters/omp/ripple';

// Built at run time, so no hook sees a whole credential.
const token = ['omp', 'test', crypto.randomUUID()].join('-');

type Seen = { tool: string; headers: Headers; ended: boolean; clientPort: number | undefined };

// A stand-in for the daemon's /mcp: records each call and answers it as `answer` says, or holds
// it until the client goes.
const startDaemon = (answer: (tool: string, index: number) => Response | 'hold') => {
  const seen: Seen[] = [];
  // Bound to 127.0.0.1, where the extension dials: a wildcard listener would share its port with
  // any other process listening on 127.0.0.1 there, a parallel daemon's tests included.
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    fetch: async (request, server) => {
      const clientPort = server.requestIP(request)?.port;
      const tool = String(Object(Object(await request.json()).params).name);
      const call: Seen = { tool, headers: request.headers, ended: false, clientPort };
      seen.push(call);
      const given = answer(tool, seen.filter((each) => each.tool === tool).length);
      if (given !== 'hold') {
        return given;
      }
      return new Promise<Response>((resolve) => {
        request.signal.addEventListener('abort', () => {
          call.ended = true;
          resolve(new Response(null, { status: 499 }));
        });
      });
    },
  });
  servers.push(server);
  const news = () => seen.filter((call) => call.tool === 'news');
  return { seen, news, port: server.port ?? 0 };
};

const asEvent = (structured: unknown) =>
  new Response(
    `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(structured) }] } })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
const you = () => asEvent({ you: 'coordinator', agents: [] });
const newsOf = (unread: number) => asEvent({ news: { unread, other: 0 }, replaced: false });
// Answers `agents`, then news once, then holds every later request.
const newsOnce =
  (unread = 3) =>
  (tool: string, index: number) =>
    tool === 'agents' ? you() : index === 1 ? newsOf(unread) : 'hold';
const holdsNews = (tool: string) => (tool === 'agents' ? you() : 'hold');
const refusedToken = () =>
  Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32001, message: `refused ${token}`, data: { code: 'token_invalid' } },
    },
    { status: 401 },
  );

type FakeContext = {
  idle: boolean;
  approvals: unknown[];
  planReview: unknown;
  // OMP's agent identity: a kind, none at all, or a getter that throws.
  kind: string | undefined | 'throws';
  throws: 'isIdle' | 'getPendingToolApprovals' | 'getPendingPlanReview' | undefined;
};

// OMP as the extension sees it: events raised by hand, a context the test changes, and what the
// extension did.
const fakeOmp = (overrides: Partial<OmpApi> = {}) => {
  const handlers = new Map<string, (event: unknown, context: OmpContext) => void>();
  const logs: string[] = [];
  const sent: string[] = [];
  const state: FakeContext = {
    idle: true,
    approvals: [],
    planReview: undefined,
    kind: 'main',
    throws: undefined,
  };
  const guarded = <Value>(method: FakeContext['throws'], value: () => Value): Value => {
    if (state.throws === method) {
      throw new Error(`${method} failed`);
    }
    return value();
  };
  const context: OmpContext = {
    isIdle: () => guarded('isIdle', () => state.idle),
    getPendingToolApprovals: () => guarded('getPendingToolApprovals', () => state.approvals),
    getPendingPlanReview: () => guarded('getPendingPlanReview', () => state.planReview),
    get agent() {
      if (state.kind === 'throws') {
        throw new Error('no identity');
      }
      return state.kind === undefined ? undefined : { kind: state.kind };
    },
  };
  const pi: OmpApi = {
    on: (event, handler) => handlers.set(event, handler),
    sendUserMessage: async (text) => {
      sent.push(text);
    },
    logger: { warn: (line) => logs.push(line) },
    ...overrides,
  };
  return {
    pi,
    logs,
    sent,
    state,
    emit: (event: string, payload: unknown = { type: event }) =>
      handlers.get(event)?.(payload, context),
  };
};

// Timers fired by hand, and a clock that never moves on its own, so no test waits on time.
const handClock = () => {
  const timers: { step: () => void; ms: number; live: boolean }[] = [];
  return {
    timers,
    now: () => 0,
    schedule: (step: () => void, ms: number) => {
      const timer = { step, ms, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    live: () => timers.filter((timer) => timer.live),
    fireAll: () => {
      for (const timer of timers.filter((each) => each.live)) {
        timer.live = false;
        timer.step();
      }
    },
  };
};

const waitFor = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
  expect(condition()).toBe(true);
};

const environmentFor = (port: number, more: Record<string, string> = {}) => ({
  RIPPLE_TOKEN: token,
  RIPPLE_PORT: String(port),
  ...more,
});

const start = (env: Record<string, string | undefined>, omp = fakeOmp(), clock = handClock()) => {
  startShell(omp.pi, { env, now: clock.now, schedule: clock.schedule });
  omp.emit('session_start');
  shells.push(omp);
  return { omp, clock };
};

const call = (port: number) =>
  callTool({ token, port }, 'agents', {}, new AbortController().signal);

let servers: ReturnType<typeof Bun.serve>[] = [];
let shells: ReturnType<typeof fakeOmp>[] = [];
afterEach(async () => {
  for (const omp of shells) {
    omp.emit('session_shutdown');
  }
  shells = [];
  await Promise.all(servers.map((server) => server.stop(true)));
  servers = [];
});

describe("The OMP extension's transport", () => {
  it('reads an answer of exactly 64 KiB', async () => {
    const body = 'x'.repeat(65_536);
    const daemon = startDaemon(() => new Response(body));

    const reply = await call(daemon.port);

    expect(reply).toMatchObject({ body });
  });

  it('refuses an answer one byte over 64 KiB as unreadable', async () => {
    const daemon = startDaemon(() => new Response('x'.repeat(65_537)));

    const reply = await call(daemon.port);

    expect(reply).toEqual({ failure: 'unreadable' });
  });

  it('reads an answer with no body as an empty one with no content type', async () => {
    const daemon = startDaemon(() => new Response(null, { status: 204 }));

    const reply = await call(daemon.port);

    expect(reply).toEqual({ contentType: null, body: '' });
  });

  it('reads a 400 answer, which is no redirect', async () => {
    const daemon = startDaemon(() =>
      Response.json(
        { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'x' } },
        { status: 400 },
      ),
    );

    const reply = await call(daemon.port);

    expect(reply).toMatchObject({ body: expect.stringContaining('-32602') });
  });

  it('treats a redirect with no body as a failure', async () => {
    const daemon = startDaemon(() => new Response(null, { status: 304 }));

    const reply = await call(daemon.port);

    expect(reply).toEqual({ failure: 'redirect' });
  });

  it('refuses an answer that is not UTF-8 as unreadable', async () => {
    const daemon = startDaemon(() => new Response(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])));

    const reply = await call(daemon.port);

    expect(reply).toEqual({ failure: 'unreadable' });
  });

  describe('treats a redirect as a failure: the token goes once, never to the target', () => {
    for (const status of [300, 307, 308]) {
      it(`for status ${status}`, async () => {
        const target = startDaemon(() => you());
        const redirecting = startDaemon(
          () =>
            new Response('moved', {
              status,
              headers: { location: `http://127.0.0.1:${target.port}/mcp` },
            }),
        );

        const reply = await call(redirecting.port);

        expect(reply).toEqual({ failure: 'redirect' });
        expect(redirecting.seen).toHaveLength(1);
        expect(target.seen).toHaveLength(0);
      });
    }
  });

  it('asks with a fetch that follows no redirect, takes no proxy, reuses nothing, prints nothing and never times out', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    try {
      await call(7475);

      const init = fetchSpy.mock.calls[0]?.[1] as Record<string, unknown> | undefined;
      expect([init?.redirect, init?.proxy, init?.keepalive, init?.verbose, init?.timeout]).toEqual([
        'manual',
        false,
        false,
        false,
        false,
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('reaches the daemon directly whatever the proxy variables say', async () => {
    const proxy = startDaemon(() => you());
    const daemon = startDaemon(() => you());
    const names = ['HTTP_PROXY', 'http_proxy', 'ALL_PROXY'] as const;
    const before = names.map((name) => process.env[name]);
    for (const name of names) {
      process.env[name] = `http://127.0.0.1:${proxy.port}`;
    }
    try {
      await call(daemon.port);
    } finally {
      names.forEach((name, index) => {
        const value = before[index];
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      });
    }

    expect(daemon.seen).toHaveLength(1);
    expect(proxy.seen).toHaveLength(0);
  });

  it('prints no request, its token included, whatever BUN_CONFIG_VERBOSE_FETCH says', async () => {
    const fixture = join(import.meta.dir, '..', 'fixtures', 'verboseOmpFetch.ts');
    const child = Bun.spawn([process.execPath, fixture], {
      env: { ...process.env, BUN_CONFIG_VERBOSE_FETCH: 'curl', OMP_FIXTURE_TOKEN: token },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    expect(exitCode).toBe(0);
    expect(stdout).toContain('the call got its body');
    expect(`${stdout}${stderr}`.includes(token)).toBe(false);
    expect(/authorization/i.test(`${stdout}${stderr}`)).toBe(false);
  });
});

describe("The OMP extension's shell", () => {
  it('holds one news request with the token, the MCP headers and the hint headers', async () => {
    const daemon = startDaemon(holdsNews);
    const hints = {
      HERDR_PANE_ID: 'pane-1',
      HERDR_SOCKET_PATH: '/run/herdr.sock',
      CLAUDE_CODE_MESSAGING_SOCKET: '/run/claude.sock',
    };

    start(environmentFor(daemon.port, hints));
    await waitFor(() => daemon.news().length === 1);

    expect(daemon.seen.map((each) => each.tool)).toEqual(['agents', 'news']);
    expect(
      daemon.seen.map((each) => ({
        authorization: each.headers.get('authorization'),
        accept: each.headers.get('accept'),
        version: each.headers.get('mcp-protocol-version'),
        pane: each.headers.get('ripple-herdr-pane'),
        socket: each.headers.get('ripple-herdr-socket'),
        claude: each.headers.get('ripple-claude-code-socket'),
      })),
    ).toEqual(
      Array(2).fill({
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
        version: '2025-11-25',
        pane: 'pane-1',
        socket: '/run/herdr.sock',
        claude: '/run/claude.sock',
      }),
    );
  });

  it('sends each hint header empty when its variable is unset', async () => {
    const daemon = startDaemon(holdsNews);

    start(environmentFor(daemon.port));
    await waitFor(() => daemon.news().length === 1);

    const [news] = daemon.news();
    expect([
      news?.headers.get('ripple-herdr-pane'),
      news?.headers.get('ripple-herdr-socket'),
      news?.headers.get('ripple-claude-code-socket'),
    ]).toEqual(['', '', '']);
  });

  it('sends the pointer for an answered news request, from the parsed counts', async () => {
    const daemon = startDaemon(newsOnce());

    const { omp } = start(environmentFor(daemon.port));
    await waitFor(() => omp.sent.length > 0);

    expect(omp.sent).toEqual([
      '<ripple>3 new messages for coordinator. Call the ripple wait tool.</ripple>',
    ]);
  });

  describe('starts nothing, and throws nothing, without a main agent identity', () => {
    const cases: [string, FakeContext['kind']][] = [
      ['when OMP names no agent', undefined],
      ["when OMP's agent identity throws", 'throws'],
    ];
    for (const [name, kind] of cases) {
      it(name, async () => {
        const daemon = startDaemon(holdsNews);
        const omp = fakeOmp();
        omp.state.kind = kind;
        const clock = handClock();

        start(environmentFor(daemon.port), omp, clock);
        // A barrier: a main session's first request reaches the same listener.
        start(environmentFor(daemon.port));
        await waitFor(() => daemon.news().length === 1);

        expect(daemon.seen.map((each) => each.tool)).toEqual(['agents', 'news']);
        expect([clock.live(), omp.logs]).toEqual([[], []]);
      });
    }
  });

  it('cancels a live retry at session_shutdown', async () => {
    const failing = startDaemon(() => new Response('not ripple', { status: 500 }));
    const { omp, clock } = start(environmentFor(failing.port));
    await waitFor(() => clock.live().length === 1);

    omp.emit('session_shutdown');

    expect(clock.live()).toEqual([]);
  });

  it('keeps one live recheck when a session change reschedules it', async () => {
    const daemon = startDaemon(newsOnce());
    const omp = fakeOmp();
    omp.state.approvals.push({ id: 'approval' });
    const { clock } = start(environmentFor(daemon.port), omp);
    await waitFor(() => clock.live().length === 1);

    omp.emit('session_switch');

    expect(clock.live().map((timer) => timer.ms)).toEqual([1000]);
    expect(clock.timers).toHaveLength(2);
  });

  it('opens nothing in a subagent session', async () => {
    const daemon = startDaemon(holdsNews);
    const omp = fakeOmp();
    omp.state.kind = 'sub';
    const clock = handClock();

    start(environmentFor(daemon.port), omp, clock);
    omp.emit('agent_end');
    // A barrier: a main session's first request reaches the same listener.
    start(environmentFor(daemon.port));
    await waitFor(() => daemon.news().length === 1);

    expect(daemon.seen.map((each) => each.tool)).toEqual(['agents', 'news']);
    expect(clock.live()).toEqual([]);
    expect(omp.logs).toEqual([]);
  });

  describe('keeps the pointer while a person is asked', () => {
    const cases: [string, (omp: ReturnType<typeof fakeOmp>) => void][] = [
      ['a tool approval waits', (omp) => omp.state.approvals.push({ id: 'approval' })],
      [
        'a plan review waits',
        (omp) => {
          omp.state.planReview = { id: 'review' };
        },
      ],
    ];
    for (const [name, arrange] of cases) {
      it(`when ${name}`, async () => {
        const daemon = startDaemon(newsOnce());
        const omp = fakeOmp();
        arrange(omp);
        const clock = handClock();

        start(environmentFor(daemon.port), omp, clock);
        await waitFor(() => clock.live().length === 1);

        expect(omp.sent).toEqual([]);
        expect(clock.live().map((timer) => timer.ms)).toEqual([1000]);
      });
    }
  });

  it('opens a new request at the end of a turn', async () => {
    const daemon = startDaemon(holdsNews);
    const { omp } = start(environmentFor(daemon.port));
    await waitFor(() => daemon.news().length === 1);
    omp.emit('agent_start');
    await waitFor(() => daemon.news()[0]?.ended === true);

    omp.emit('agent_end');

    await waitFor(() => daemon.news().length === 2);
    expect(daemon.seen.map((each) => each.tool)).toEqual(['agents', 'news', 'news']);
  });

  it('logs a news call that fails once the name is known, and retries through the backoff', async () => {
    const daemon = startDaemon((tool) => (tool === 'agents' ? you() : refusedToken()));
    const { omp, clock } = start(environmentFor(daemon.port));

    await waitFor(() => clock.live().length === 1);

    expect(daemon.seen.map((each) => each.tool)).toEqual(['agents', 'news']);
    expect(omp.logs).toEqual([lines.causes.token_invalid]);
    expect(clock.live().map((timer) => timer.ms)).toEqual([1000]);
  });

  it('aborts the held request when a turn starts: the daemon sees the connection end', async () => {
    const daemon = startDaemon(holdsNews);
    const { omp } = start(environmentFor(daemon.port));
    await waitFor(() => daemon.news().length === 1);

    omp.emit('agent_start');

    await waitFor(() => daemon.news()[0]?.ended === true);
  });

  it('sends no kept count at an agent_end that will continue', async () => {
    const daemon = startDaemon(newsOnce());
    const omp = fakeOmp();
    omp.state.approvals.push({ id: 'approval' });
    const clock = handClock();
    start(environmentFor(daemon.port), omp, clock);
    await waitFor(() => clock.live().length === 1);
    omp.emit('agent_start');
    omp.state.approvals.pop();

    omp.emit('agent_end', { type: 'agent_end', messages: [], willContinue: true });

    expect(omp.sent).toEqual([]);
  });

  it('sends the kept count at the final agent_end', async () => {
    const daemon = startDaemon(newsOnce());
    const omp = fakeOmp();
    omp.state.approvals.push({ id: 'approval' });
    const clock = handClock();
    start(environmentFor(daemon.port), omp, clock);
    await waitFor(() => clock.live().length === 1);
    omp.emit('agent_start');
    omp.state.approvals.pop();

    omp.emit('agent_end', { type: 'agent_end', messages: [] });

    expect(omp.sent).toEqual([
      '<ripple>3 new messages for coordinator. Call the ripple wait tool.</ripple>',
    ]);
  });

  describe('drops the held request and opens another when the session changes', () => {
    for (const event of ['session_switch', 'session_branch']) {
      it(`on ${event}`, async () => {
        const daemon = startDaemon(holdsNews);
        const { omp } = start(environmentFor(daemon.port));
        await waitFor(() => daemon.news().length === 1);

        omp.emit(event);

        await waitFor(() => daemon.news().length === 2 && daemon.news()[0]?.ended === true);
      });
    }
  });

  it('stops asking at session_shutdown: the request ends and no timer stays live', async () => {
    const daemon = startDaemon(holdsNews);
    const { omp, clock } = start(environmentFor(daemon.port));
    await waitFor(() => daemon.news().length === 1);

    omp.emit('session_shutdown');

    await waitFor(() => daemon.news()[0]?.ended === true);
    expect(clock.live()).toEqual([]);
  });

  it('holds one request after a turn that a send started at once', async () => {
    const daemon = startDaemon(newsOnce());
    const omp = fakeOmp({
      sendUserMessage: async (text) => {
        omp.sent.push(text);
        omp.emit('agent_start');
      },
    });

    start(environmentFor(daemon.port), omp);
    await waitFor(() => omp.sent.length === 1);
    omp.emit('agent_end');
    await waitFor(() => daemon.news().length >= 2);

    // The first news call was answered; of the later ones only the newest may still be held.
    const held = daemon
      .news()
      .slice(1)
      .filter((each) => !each.ended);
    expect(held).toHaveLength(1);
    expect(held[0]).toBe(daemon.news().at(-1));
  });

  it('logs each failure with a fixed line naming no token, nor the Authorization header', async () => {
    const refusing = startDaemon(refusedToken);
    const target = startDaemon(() => you());
    const redirecting = startDaemon(
      () =>
        new Response(token, {
          status: 307,
          headers: { location: `http://127.0.0.1:${target.port}/` },
        }),
    );
    const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const closedPort = closed.port ?? 0;
    await closed.stop(true);

    const runs = [refusing.port, redirecting.port, closedPort].map((port) =>
      start(environmentFor(port)),
    );
    await waitFor(() => runs.every(({ omp }) => omp.logs.length > 0));

    expect(runs.map(({ omp }) => omp.logs)).toEqual([
      [lines.causes.token_invalid],
      [lines.causes.redirect],
      [lines.causes.unreachable],
    ]);
    const everything = runs.flatMap(({ omp }) => [...omp.logs, ...omp.sent]).join('\n');
    expect(everything.includes(token)).toBe(false);
    expect(/authorization/i.test(everything)).toBe(false);
  });

  it('makes no more requests than the backoff allows against a failing daemon, each on its own connection', async () => {
    const failing = startDaemon(() => new Response('not ripple', { status: 500 }));
    const { clock } = start(environmentFor(failing.port));

    for (let attempt = 1; attempt <= 6; attempt++) {
      await waitFor(() => clock.live().length === 1);
      expect(failing.seen).toHaveLength(attempt);
      clock.fireAll();
    }
    await waitFor(() => clock.live().length === 1);

    expect(failing.seen).toHaveLength(7);
    expect(new Set(failing.seen.map((call) => call.clientPort)).size).toBe(7);
    expect(clock.timers.map((timer) => timer.ms)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });

  describe('keeps working when OMP throws', () => {
    const methods = ['isIdle', 'getPendingToolApprovals', 'getPendingPlanReview'] as const;
    for (const method of methods) {
      it(`when ${method} throws, it keeps the count and checks again`, async () => {
        const daemon = startDaemon(newsOnce());
        const omp = fakeOmp();
        omp.state.throws = method;
        const clock = handClock();

        start(environmentFor(daemon.port), omp, clock);
        await waitFor(() => clock.live().length === 1);
        omp.state.throws = undefined;
        clock.fireAll();

        await waitFor(() => omp.sent.length === 1);
      });
    }

    it('when its log call throws, it still retries through the backoff', async () => {
      const refusing = startDaemon(refusedToken);
      const omp = fakeOmp({
        logger: {
          warn: () => {
            throw new Error('the log is full');
          },
        },
      });
      const clock = handClock();

      start(environmentFor(refusing.port), omp, clock);
      await waitFor(() => clock.live().length === 1);
      clock.fireAll();

      await waitFor(() => refusing.seen.length === 2);
    });

    it('takes a sendUserMessage that throws for a pointer OMP refused', async () => {
      const daemon = startDaemon(newsOnce());
      const attempts: string[] = [];
      const omp = fakeOmp({
        sendUserMessage: (text) => {
          attempts.push(text);
          throw new Error('not admitted');
        },
      });
      const clock = handClock();

      start(environmentFor(daemon.port), omp, clock);
      await waitFor(() => omp.logs.length === 1);

      expect(omp.logs).toEqual([lines.sendFailed]);
      expect(attempts).toHaveLength(1);
      expect(clock.live().map((timer) => timer.ms)).toEqual([1000]);
    });
  });

  it('logs a pointer OMP rejected once, and does not send it again', async () => {
    const daemon = startDaemon(newsOnce(1));
    const attempts: string[] = [];
    const omp = fakeOmp({
      sendUserMessage: (text) => {
        attempts.push(text);
        return Promise.reject(new Error('PromptDroppedError'));
      },
    });

    start(environmentFor(daemon.port), omp);
    await waitFor(() => omp.logs.length === 1);
    omp.emit('agent_end');

    expect(omp.logs).toEqual([lines.sendFailed]);
    expect(attempts).toHaveLength(1);
  });
});

describe("The OMP extension's own timers and entry point", () => {
  it('counts milliseconds on a monotonic clock', () => {
    const first = realClock();

    expect(realClock()).toBeGreaterThanOrEqual(first);
    expect(Number.isFinite(first)).toBe(true);
  });

  it('runs a scheduled step once its time is up, and never once it is cancelled', () => {
    jest.useFakeTimers();
    try {
      const steps: string[] = [];
      scheduleWithTimers(() => steps.push('ran'), 1000);
      const cancel = scheduleWithTimers(() => steps.push('cancelled one ran'), 1000);
      cancel();

      jest.advanceTimersByTime(1000);

      expect(steps).toEqual(['ran']);
    } finally {
      jest.useRealTimers();
    }
  });

  it("starts from OMP's factory with the process environment", async () => {
    const daemon = startDaemon(holdsNews);
    const before = { token: process.env.RIPPLE_TOKEN, port: process.env.RIPPLE_PORT };
    process.env.RIPPLE_TOKEN = token;
    process.env.RIPPLE_PORT = String(daemon.port);
    const omp = fakeOmp();
    try {
      ripple(omp.pi);
      omp.emit('session_start');

      await waitFor(() => daemon.news().length === 1);
    } finally {
      omp.emit('session_shutdown');
      for (const [name, value] of [
        ['RIPPLE_TOKEN', before.token],
        ['RIPPLE_PORT', before.port],
      ] as const) {
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      }
    }
    expect(daemon.seen.map((each) => each.tool)).toEqual(['agents', 'news']);
  });
});
