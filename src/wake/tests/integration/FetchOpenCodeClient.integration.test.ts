import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FetchOpenCodeClient,
  type FetchOpenCodeClientOptions,
} from '@/wake/infrastructure/adapters/opencode/FetchOpenCodeClient';
import {
  type OpenCodeService,
  OpenCodeSessionNotFound,
} from '@/wake/infrastructure/adapters/opencode/OpenCodeClient';
import {
  answeringAs,
  json,
  noAnswer,
  type ScriptedOpenCode,
  sse,
  startScriptedOpenCode,
  turnEnd,
  writeServiceFile,
} from '@/wake/tests/fakes/ScriptedOpenCode';

// This test process: a live process of this user, as the shared service is.
const pid = process.pid;
// Built at run time, so no hook sees a whole credential.
const password = ['pw', crypto.randomUUID()].join('-');
const basic = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
const refusedUrl = 'opencode service file names a url that is not plain http on a loopback host';

// An idle service with nothing pending.
const healthy = (servicePid = pid) => answeringAs(servicePid);

// Whether signal 0 reaches a pid: a live process this user may signal.
const signalReaches = (target: number) => {
  try {
    process.kill(target, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

// Timers the test fires by hand, so no test waits on a clock.
const handClock = () => {
  const timers: { step: () => void; waitMs: number; cancelled: boolean }[] = [];
  return {
    timers,
    live: (waitMs: number) => timers.filter((timer) => !timer.cancelled && timer.waitMs === waitMs),
    schedule: (step: () => void, waitMs: number) => {
      const timer = { step, waitMs, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    fire: (waitMs: number) => {
      for (const timer of timers.filter((each) => !each.cancelled && each.waitMs === waitMs)) {
        timer.cancelled = true;
        timer.step();
      }
    },
  };
};

let stateHome: string;
let servers: ScriptedOpenCode[] = [];
const scripted = (...args: Parameters<typeof startScriptedOpenCode>) => {
  const server = startScriptedOpenCode(...args);
  servers.push(server);
  return server;
};
beforeEach(async () => {
  stateHome = await mkdtemp(join(tmpdir(), 'ripple-opencode-'));
});
afterEach(async () => {
  for (const server of servers) {
    server.stop();
  }
  servers = [];
  await rm(stateHome, { recursive: true, force: true });
});

const clientFor = async (
  openCode: ScriptedOpenCode,
  serviceFile: Record<string, unknown> = { url: openCode.url, pid, password },
  options: FetchOpenCodeClientOptions = {},
) => new FetchOpenCodeClient(await writeServiceFile(stateHome, serviceFile), options);

const failureOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('the call did not fail');
};

const watching = (client: FetchOpenCodeClient, service: OpenCodeService) => {
  const seen = { subscribed: 0, turnEnds: [] as string[], ends: [] as [boolean, string][] };
  const unwatch = client.watch(service, {
    onSubscribed: async () => {
      seen.subscribed++;
    },
    onTurnEnd: async (session) => {
      seen.turnEnds.push(session);
    },
    onEnd: (subscribed, cause) => {
      seen.ends.push([subscribed, cause]);
    },
  });
  return { seen, unwatch };
};

// A server that records what reaches it and answers 502: a proxy, or a redirect's target.
const standIn = () => {
  const reached: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      reached.push(request.headers.get('authorization') ?? '');
      return new Response('stand-in', { status: 502 });
    },
  });
  return { reached, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
};

// Sets each variable for the length of a test, and restores it as it was: deleted when it was
// unset, since assigning undefined would set the text "undefined".
const withVariables = async (variables: Record<string, string>, run: () => Promise<void>) => {
  const saved = Object.fromEntries(Object.keys(variables).map((name) => [name, process.env[name]]));
  Object.assign(process.env, variables);
  try {
    await run();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
};

describe("The OpenCode client's service file", () => {
  it('reaches the service its file names, with Basic authentication on every request', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);

    const service = await client.service();
    await client.activeSessions(service);
    await client.prompt(service, 'ses_a', 'hello');

    expect(openCode.requests.map((request) => request.authorization)).toEqual([
      basic,
      basic,
      basic,
    ]);
  });
  it('sends no authorization when the file holds no password', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, { url: openCode.url, pid });

    await client.activeSessions(await client.service());

    expect(openCode.requests.map((request) => request.authorization)).toEqual([null, null]);
  });
  it('fails, sending nothing, when the file is missing', async () => {
    const client = new FetchOpenCodeClient(join(stateHome, 'opencode', 'service.json'));

    expect(await failureOf(client.service())).toBe('opencode service file not found');
  });
  it.each([
    ['an empty file', '', 'opencode service file is not JSON'],
    ['not JSON', '{url', 'opencode service file is not JSON'],
    ['a JSON list', '[]', 'opencode service file is not a JSON object'],
    ['null', 'null', 'opencode service file is not a JSON object'],
    ['no url', { pid }, 'opencode service file has no url'],
    ['a url that is a number', { url: 4096, pid }, 'opencode service file has no url'],
    ['no pid', { url: 'URL' }, 'opencode service file has no valid pid'],
    ['a pid that is text', { url: 'URL', pid: '42' }, 'opencode service file has no valid pid'],
    ['a negative pid', { url: 'URL', pid: -1 }, 'opencode service file has no valid pid'],
    ['pid 0', { url: 'URL', pid: 0 }, 'opencode service file has no valid pid'],
    [
      'more than 4096 bytes',
      `{"url":"URL","pid":1,"padding":"${'x'.repeat(4_100)}"}`,
      'opencode service file is over 4096 bytes',
    ],
    ['a pid that is not whole', { url: 'URL', pid: 1.5 }, 'opencode service file has no valid pid'],
    [
      'a password that is a number',
      { url: 'URL', pid, password: 7 },
      'opencode service file has a password that is not a string',
    ],
    [
      'a password that is null',
      { url: 'URL', pid, password: null },
      'opencode service file has a password that is not a string',
    ],
  ])('fails, sending nothing, for a file with %s', async (_case, content, cause) => {
    const openCode = scripted(healthy());
    const file =
      typeof content === 'string'
        ? content
        : JSON.stringify(content).replace('"URL"', JSON.stringify(openCode.url));
    const client = new FetchOpenCodeClient(await writeServiceFile(stateHome, file));

    expect(await failureOf(client.service())).toBe(cause);
    expect(openCode.requests).toEqual([]);
  });
  // Each URL but the last two reaches the scripted service when nothing refuses it.
  it.each([
    ['https', (port: string) => `https://127.0.0.1:${port}`],
    ['a host that is not loopback', (port: string) => `http://0.0.0.0:${port}`],
    ['credentials', (port: string) => `http://opencode:x@127.0.0.1:${port}`],
    ['a user name', (port: string) => `http://opencode@127.0.0.1:${port}`],
    ['a password alone', (port: string) => `http://:x@127.0.0.1:${port}`],
    ['a query', (port: string) => `http://127.0.0.1:${port}/?x=1`],
    ['a fragment', (port: string) => `http://127.0.0.1:${port}/#x`],
    ['a lookalike of 127.0.0.1', (port: string) => `http://127.0.0.1.example:${port}`],
    ['a lookalike of localhost', (port: string) => `http://localhost.:${port}`],
    ['text that is not a URL', () => 'not a url'],
  ])('refuses a url with %s, sending nothing to it', async (_case, urlOf) => {
    const openCode = scripted(healthy());
    const port = new URL(openCode.url).port;
    const reachable = await fetch(`http://0.0.0.0:${port}/api/info`, { proxy: false });
    const requestsBefore = openCode.requests.length;
    const client = await clientFor(openCode, { url: urlOf(port), pid, password });

    const failure = await failureOf(client.service());

    expect(reachable.ok).toBe(true);
    expect(failure).toBe(refusedUrl);
    expect(openCode.requests).toHaveLength(requestsBefore);
  });
  it.each([
    ['localhost', 'localhost'],
    ['the IPv6 loopback', '[::1]'],
  ])('reaches a service on %s', async (_case, host) => {
    const openCode = scripted(healthy());
    const port = new URL(openCode.url).port;
    const client = await clientFor(openCode, { url: `http://${host}:${port}`, pid });

    const outcome = await client.service().then(
      () => 'reached',
      (error: Error) => error.message,
    );

    expect(outcome).toMatch(/^(reached|opencode GET \/api\/info: .+)$/);
  });
  const refusedPid = 'opencode service file names a pid that is not a live process of this user';
  it('sends nothing, password included, to a service whose pid is a process that has ended', async () => {
    const openCode = scripted(healthy());
    const ended = Bun.spawn(['true']);
    await ended.exited;
    const client = await clientFor(openCode, { url: openCode.url, pid: ended.pid, password });

    const failure = await failureOf(client.service());

    expect(failure).toBe(refusedPid);
    expect(openCode.requests).toEqual([]);
  });
  it("sends nothing, password included, to a service whose pid is another user's process", async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, undefined, { isOwnProcess: () => false });

    const failure = await failureOf(client.service());

    expect(failure).toBe(refusedPid);
    expect(openCode.requests).toEqual([]);
  });
  // shortcut: pid 1 is another user's process wherever signal 0 cannot reach it (launchd or init
  // owned by root); where it can (running as root, or a container whose pid 1 is this user's), the
  // row is skipped and the injected check above stands alone.
  it.skipIf(signalReaches(1))("finds pid 1, another user's process, not its own", async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, { url: openCode.url, pid: 1, password });

    const failure = await failureOf(client.service());

    expect(failure).toBe(refusedPid);
    expect(openCode.requests).toEqual([]);
  });
  it('never trusts a stale file again, even once its pid is a live process of ours', async () => {
    const openCode = scripted(healthy());
    let live = false;
    const client = await clientFor(openCode, undefined, { isOwnProcess: () => live });
    const first = await failureOf(client.service());

    live = true;
    const second = await failureOf(client.service());

    expect([first, second]).toEqual([refusedPid, refusedPid]);
    expect(openCode.requests).toEqual([]);
  });
  const refusedStart = 'opencode service file names a pid whose process started after the file';
  it('sends nothing, password included, to a live process of ours started after the file', async () => {
    const openCode = scripted(healthy());
    const later = Bun.spawn(['sleep', '30']);
    const path = await writeServiceFile(stateHome, { url: openCode.url, pid: later.pid, password });
    // The file was written a minute before the process started: a dead service's pid reused.
    const written = new Date(Date.now() - 60_000);
    await utimes(path, written, written);
    const client = new FetchOpenCodeClient(path);

    const failure = await failureOf(client.service()).finally(() => later.kill());

    expect(failure).toBe(refusedStart);
    expect(openCode.requests).toEqual([]);
  });
  it('sends nothing to a live process of ours whose start time is unknown', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, undefined, { startedAt: async () => undefined });

    const failure = await failureOf(client.service());

    expect(failure).toBe(refusedStart);
    expect(openCode.requests).toEqual([]);
  });
  it('never trusts a file again once its process started after it', async () => {
    const openCode = scripted(healthy());
    let started = Date.now() + 60_000;
    const client = await clientFor(openCode, undefined, { startedAt: async () => started });
    const first = await failureOf(client.service());

    started = 0;
    const second = await failureOf(client.service());

    expect([first, second]).toEqual([refusedStart, refusedPid]);
    expect(openCode.requests).toEqual([]);
  });
  it("reaches a service whose process ps dates, whatever the daemon's own zone and locale", async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const own = { TZ: process.env.TZ, LC_ALL: process.env.LC_ALL };
    // Fourteen hours ahead of UTC: a start read in this zone would come after the file.
    Object.assign(process.env, { TZ: 'Pacific/Kiritimati', LC_ALL: 'de_DE.UTF-8' });

    await client.service().finally(() => {
      for (const [name, value] of Object.entries(own)) {
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      }
    });

    expect(openCode.requests.map((request) => request.path)).toEqual(['/api/info']);
  });
  it('reaches a service whose process started in the second the file was written', async () => {
    const openCode = scripted(healthy());
    const path = await writeServiceFile(stateHome, { url: openCode.url, pid, password });
    const written = Bun.file(path).lastModified;
    const client = new FetchOpenCodeClient(path, { startedAt: async () => written });

    await client.service();

    expect(openCode.requests.map((request) => request.path)).toEqual(['/api/info']);
  });
  it('reaches a service whose pid is 1 when it is a live process of ours', async () => {
    const openCode = scripted(healthy(1));
    const client = await clientFor(
      openCode,
      { url: openCode.url, pid: 1 },
      { isOwnProcess: () => true },
    );

    await client.service();

    expect(openCode.requests.map((request) => request.path)).toEqual(['/api/info']);
  });
  it('reads a service file of exactly 4096 bytes', async () => {
    const openCode = scripted(healthy());
    const fields = JSON.stringify({ url: openCode.url, pid, password, padding: '' });
    const padded = fields.replace(
      '"padding":""',
      `"padding":"${'x'.repeat(4_096 - fields.length)}"`,
    );
    const client = new FetchOpenCodeClient(await writeServiceFile(stateHome, padded));

    await client.service();

    expect([padded.length, openCode.requests.length]).toEqual([4_096, 1]);
  });
  it('reaches a stale file once it is rewritten', async () => {
    const openCode = scripted(healthy());
    let live = false;
    const client = await clientFor(openCode, undefined, { isOwnProcess: () => live });
    await failureOf(client.service());

    live = true;
    await writeServiceFile(stateHome, { url: openCode.url, pid, password: 'new' });
    await client.service();

    expect(openCode.requests.map((request) => request.path)).toEqual(['/api/info']);
  });
  it('reaches only the new service once the file is rewritten between two wakes', async () => {
    const first = scripted(healthy());
    const second = scripted(healthy());
    const client = await clientFor(first, { url: first.url, pid, password });
    await client.service();

    await writeServiceFile(stateHome, { url: second.url, pid, password: 'other' });
    await client.service();

    expect(first.requests).toHaveLength(1);
    expect(second.requests.map((request) => request.authorization)).toEqual([
      `Basic ${Buffer.from('opencode:other').toString('base64')}`,
    ]);
  });
  it.each([
    [
      'another pid, a stale file',
      healthy(pid + 100_000),
      'the service answers another pid than its file',
    ],
    [
      'an answer that is not an object',
      () => json([]),
      'the service answers another pid than its file',
    ],
    ['401', () => json({}, 401), 'HTTP 401'],
  ])('calls nothing else when /api/info answers %s', async (_case, answer, cause) => {
    const openCode = scripted(answer);
    const client = await clientFor(openCode);

    const failure = await failureOf(client.service());

    expect(failure).toBe(`opencode GET /api/info: ${cause}`);
    expect(openCode.requests.map((request) => request.path)).toEqual(['/api/info']);
  });
});

describe('The OpenCode client', () => {
  it("posts the pointer as a queued user message to the session's prompt", async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);

    await client.prompt(await client.service(), 'ses_abc', '<ripple>news</ripple>');

    const posted = openCode.requests.at(-1);
    expect([posted?.method, posted?.path]).toEqual(['POST', '/api/session/ses_abc/prompt']);
    expect(JSON.parse(posted?.body ?? '')).toEqual({
      text: '<ripple>news</ripple>',
      delivery: 'queue',
    });
  });
  it.each([
    ['nothing pending', [], [], false],
    ['a permission request', [{ id: 'per_1' }], [], true],
    ['a form', [], [{ id: 'frm_1' }], true],
  ])(
    'reads the running sessions, and whether %s waits on a person',
    async (_case, permissions, forms, waits) => {
      const openCode = scripted((request) => {
        if (request.path === '/api/session/active') {
          return json({ data: { ses_a: { type: 'running' }, ses_b: { type: 'running' } } });
        }
        if (request.path === '/api/session/ses_a/permission') {
          return json({ data: permissions });
        }
        if (request.path === '/api/session/ses_a/form') {
          return json({ data: forms });
        }
        return healthy()(request);
      });
      const client = await clientFor(openCode);
      const service = await client.service();

      const answers = [
        [...(await client.activeSessions(service))],
        await client.waitsOnPerson(service, 'ses_a'),
      ];

      expect(answers).toEqual([['ses_a', 'ses_b'], waits]);
    },
  );
  it.each([
    ['active', 'not JSON', '{', 'the answer is not JSON'],
    ['active', 'a list', '[]', 'the answer is not a JSON object'],
    ['active', 'data as a list', '{"data":[]}', 'data is not an object'],
    ['active', 'no data', '{}', 'data is not an object'],
    ['permission', 'not JSON', 'x', 'the answer is not JSON'],
    ['permission', 'data as an object', '{"data":{}}', 'data is not a list'],
    ['form', 'a string', '"x"', 'the answer is not a JSON object'],
    ['form', 'no data', '{}', 'data is not a list'],
  ])('fails, never reading idle, when %s answers %s', async (route, _case, answer, cause) => {
    const openCode = scripted((request) =>
      request.path.endsWith(`/${route}`) ? new Response(answer) : healthy()(request),
    );
    const client = await clientFor(openCode);
    const service = await client.service();
    const call =
      route === 'active'
        ? () => client.activeSessions(service)
        : () => client.waitsOnPerson(service, 'ses_a');

    const failure = await failureOf(call());

    expect(failure).toMatch(new RegExp(`^opencode GET /api/session/\\S+: ${cause}$`));
  });
  it.each([401, 404, 409, 500])(
    'fails with a cause that names the status %i and never the password',
    async (status) => {
      const openCode = scripted((request) =>
        request.path.endsWith('/prompt') ? json({ password }, status) : healthy()(request),
      );
      const client = await clientFor(openCode);

      const failure = await failureOf(client.prompt(await client.service(), 'ses_a', 'x'));

      expect(failure).toBe(`opencode POST /api/session/ses_a/prompt: HTTP ${status}`);
    },
  );
  it.each([
    ['permission', 'GET', 404, 'SessionNotFoundError', 'session not found'],
    ['form', 'GET', 404, 'SessionNotFoundError', 'session not found'],
    ['prompt', 'POST', 404, 'SessionNotFoundError', 'session not found'],
    ['permission', 'GET', 404, 'LocationNotFoundError', 'HTTP 404'],
    ['permission', 'GET', 500, 'SessionNotFoundError', 'HTTP 500'],
    ['permission', 'GET', 404, undefined, 'HTTP 404'],
  ])(
    'tells an answer of %s (%s) %i tagged %s as session not found only when it is a tagged 404',
    async (route, method, status, tag, cause) => {
      // No tag: an answer that is not JSON.
      const openCode = scripted((request) =>
        request.path.endsWith(`/${route}`)
          ? tag === undefined
            ? new Response('Not Found', { status })
            : json({ _tag: tag, sessionID: 'ses_a', message: 'not found' }, status)
          : healthy()(request),
      );
      const client = await clientFor(openCode);
      const service = await client.service();
      const call =
        route === 'prompt'
          ? client.prompt(service, 'ses_a', 'x')
          : client.waitsOnPerson(service, 'ses_a');

      const failure = await call.then(
        () => undefined,
        (error: Error) => error,
      );

      expect([failure instanceof OpenCodeSessionNotFound, failure?.message]).toEqual([
        cause === 'session not found',
        `opencode ${method} /api/session/ses_a/${route}: ${cause}`,
      ]);
    },
  );
  it('reads an answer of exactly its byte cap', async () => {
    const answer = JSON.stringify({ data: {}, padding: '' });
    const exact = answer.replace(
      '"padding":""',
      `"padding":"${'x'.repeat(1_000 - answer.length)}"`,
    );
    const openCode = scripted((request) =>
      request.path === '/api/session/active' ? new Response(exact) : healthy()(request),
    );
    const client = await clientFor(openCode, undefined, { maxBytes: 1_000 });

    const running = await client.activeSessions(await client.service());

    expect([exact.length, running.size]).toEqual([1_000, 0]);
  });
  it('sends a JSON content type with the prompt only', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);

    await client.prompt(await client.service(), 'ses_a', 'x');

    expect(openCode.requests.map((request) => request.contentType)).toEqual([
      null,
      'application/json',
    ]);
  });
  it('fails an answer over its byte cap', async () => {
    const openCode = scripted((request) =>
      request.path === '/api/session/active'
        ? new Response(JSON.stringify({ data: {}, padding: 'x'.repeat(2_000) }))
        : healthy()(request),
    );
    const client = await clientFor(openCode, undefined, { maxBytes: 1_000 });
    const service = await client.service();

    expect(await failureOf(client.activeSessions(service))).toBe(
      'opencode GET /api/session/active: the answer is over 1000 bytes',
    );
  });
  it.each([
    ['GET', '/api/info', 302],
    ['POST', '/api/session/ses_a/prompt', 307],
  ])('follows no redirect of %s %s, so its target gets nothing', async (method, path, status) => {
    const target = standIn();
    const openCode = scripted((request) =>
      request.path === path
        ? new Response(null, { status, headers: { location: `${target.url}/x` } })
        : healthy()(request),
    );
    const client = await clientFor(openCode);
    try {
      const calling =
        method === 'GET'
          ? client.service()
          : client.service().then((service) => client.prompt(service, 'ses_a', 'x'));
      const failure = await failureOf(calling);

      expect(failure).toStartWith(`opencode ${method} ${path}: `);
      expect(target.reached).toEqual([]);
    } finally {
      target.stop();
    }
  });
  it('fails a call with no answer at its timeout, and ends its connection', async () => {
    const clock = handClock();
    const openCode = scripted((request) =>
      request.path === '/api/session/active' ? noAnswer : healthy()(request),
    );
    const client = await clientFor(openCode, undefined, { schedule: clock.schedule });
    const service = await client.service();

    const failing = failureOf(client.activeSessions(service));
    await waitFor(() => openCode.requests.length === 2);
    clock.fire(5_000);
    const failure = await failing;
    await waitFor(() => openCode.pendingRequests() === 0);

    expect(failure).toBe('opencode GET /api/session/active: no answer within 5000 ms');
    expect(openCode.pendingRequests()).toBe(0);
  });
  it('ends every call in flight at close, and fails every later call at once', async () => {
    const openCode = scripted((request) =>
      request.path === '/api/session/active' ? noAnswer : healthy()(request),
    );
    const client = await clientFor(openCode);
    const service = await client.service();
    const inFlight = failureOf(client.activeSessions(service));
    await waitFor(() => openCode.requests.length === 2);

    client.close();
    const later = await failureOf(client.waitsOnPerson(service, 'ses_a'));

    expect(await inFlight).toBe('opencode GET /api/session/active: the client is closed');
    expect(later).toBe('opencode GET /api/session/ses_a/permission: the client is closed');
    expect(openCode.requests).toHaveLength(2);
  });
  it('opens a connection of its own for each call', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const service = await client.service();

    await client.activeSessions(service);
    await client.activeSessions(service);

    expect(new Set(openCode.requests.map((request) => request.port)).size).toBe(3);
  });
  it.each(['HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'])(
    'never sends the password through a proxy that %s names, and names it in no failure',
    async (variable) => {
      const proxy = standIn();
      const openCode = scripted((request) =>
        request.path.endsWith('/form') ? json({}, 401) : healthy()(request),
      );
      const client = await clientFor(openCode);
      try {
        await withVariables({ [variable]: proxy.url }, async () => {
          const service = await client.service();
          await client.prompt(service, 'ses_a', 'x');
          const causes = [await failureOf(client.waitsOnPerson(service, 'ses_a'))];
          const { seen, unwatch } = watching(client, service);
          await waitFor(() => seen.subscribed === 1);
          unwatch();

          expect(proxy.reached).toEqual([]);
          expect(openCode.requests.every((request) => request.authorization === basic)).toBe(true);
          expect(causes.join('\n').split(password)).toHaveLength(1);
          expect(causes.join('\n')).not.toContain(basic);
        });
      } finally {
        proxy.stop();
      }
    },
  );
  it('prints no header under a verbose fetch setting, which prints them for a plain fetch', async () => {
    const openCode = scripted(healthy());
    const serviceFile = await writeServiceFile(stateHome, { url: openCode.url, pid, password });
    const script = [
      "import { FetchOpenCodeClient } from '@/wake/infrastructure/adapters/opencode/FetchOpenCodeClient';",
      'const [file, url, header] = process.argv.slice(-3);',
      'const client = new FetchOpenCodeClient(file);',
      'await client.activeSessions(await client.service());',
      "await fetch(url + '/plain', { headers: { authorization: header }, proxy: false });",
    ].join('\n');
    const child = Bun.spawn(
      [process.execPath, '-e', script, serviceFile, openCode.url, 'Basic plain-control'],
      {
        cwd: join(import.meta.dir, '..', '..', '..', '..'),
        env: { ...process.env, BUN_CONFIG_VERBOSE_FETCH: 'curl' },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const printed = stdout + stderr;

    expect(openCode.requests.map((request) => request.path)).toEqual([
      '/api/info',
      '/api/session/active',
      '/plain',
    ]);
    expect(printed).toContain('Basic plain-control');
    expect(printed.split(password)).toHaveLength(1);
    expect(printed).not.toContain(basic);
    expect(printed).not.toContain(basic.slice('Basic '.length));
  });
});

describe("The OpenCode client's event stream", () => {
  it('subscribes to the three ends of a turn, and reports the subscription and each end', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const service = await client.service();

    const { seen, unwatch } = watching(client, service);
    await waitFor(() => seen.subscribed === 1);
    openCode.push(': heartbeat\n\n');
    openCode.push(turnEnd('ses_a'));
    openCode.push(turnEnd('ses_b', 'session.execution.failed'));
    openCode.push(turnEnd('ses_c', 'session.execution.interrupted'));
    openCode.push(
      sse({ id: 'evt_3', type: 'session.execution.started', data: { sessionID: 'x' } }),
    );
    await waitFor(() => seen.turnEnds.length === 3);
    unwatch();

    expect(openCode.requests.at(-1)?.types).toEqual([
      'session.execution.succeeded',
      'session.execution.failed',
      'session.execution.interrupted',
    ]);
    expect(openCode.requests.at(-1)?.authorization).toBe(basic);
    expect(seen).toEqual({ subscribed: 1, turnEnds: ['ses_a', 'ses_b', 'ses_c'], ends: [] });
  });
  // A turn end of exactly 100 characters, padded with spaces JSON allows, the stream's cap below.
  const atCap = (() => {
    const event = 'data: {"type":"session.execution.succeeded","data":{"sessionID":"ses_a"}}';
    return `${event.slice(0, -1)}${' '.repeat(100 - event.length)}}`;
  })();
  // Raw text the service pushes after its subscription, parsed over the real stream: how the text
  // splits into chunks is the parser's own table (splitServerSentEvents.test.ts).
  const succeeded = '{"type":"session.execution.succeeded","data":{"sessionID":"ses_a"}}';
  it.each<[string, string[], string[], [boolean, string][]]>([
    ['CRLF line ends', [`data: ${succeeded}\r\n\r\n`], ['ses_a'], []],
    [
      'data on two lines',
      ['data: {"type":"session.execution.succeeded",\ndata: "data":{"sessionID":"ses_a"}}\n\n'],
      ['ses_a'],
      [],
    ],
    ['data with no space after the colon', [`data:${succeeded}\n\n`], ['ses_a'], []],
    [
      'data with no space after the colon, whose value holds one',
      ['data:{"type":"session.execution.succeeded","data":{"sessionID":"ses_a b"}}\n\n'],
      ['ses_a b'],
      [],
    ],
    [
      'data lines joined by a line break, which a number cannot span',
      ['data: {"type":"session.execution.succeeded","n":1\ndata: 2}\n\n'],
      [],
      [[true, 'opencode GET /api/event: an event is not JSON']],
    ],
    [
      'a turn end whose session is not text',
      ['data: {"type":"session.execution.succeeded","data":{"sessionID":5}}\n\n'],
      [],
      [],
    ],
    ['a second server.connected', ['data: {"type":"server.connected","data":{}}\n\n'], [], []],
    [
      'JSON that is not an object',
      ['data: [1]\n\n'],
      [],
      [[true, 'opencode GET /api/event: an event is not a JSON object']],
    ],
    [
      'an event that is not JSON',
      ['data: {not json\n\n'],
      [],
      [[true, 'opencode GET /api/event: an event is not JSON']],
    ],
    [
      'an unfinished event over the cap',
      [`data: ${'x'.repeat(200)}`],
      [],
      [[true, 'opencode GET /api/event: an event is over 100 bytes']],
    ],
    ['an event as long as the cap before its blank line', [`${atCap}\n\n`], ['ses_a'], []],
  ])('reads %s', async (_case, writes, turnEnds, ends) => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, undefined, { maxBytes: 100 });
    const { seen, unwatch } = watching(client, await client.service());
    await waitFor(() => seen.subscribed === 1);

    for (const write of writes) {
      openCode.push(write);
    }
    // A last turn end marks the end of the pieces, for a row whose stream goes on.
    if (ends.length === 0) {
      openCode.push(turnEnd('ses_last'));
    }
    await waitFor(() => seen.turnEnds.includes('ses_last') || seen.ends.length > 0);
    unwatch();

    expect([
      seen.subscribed,
      seen.turnEnds.filter((session) => session !== 'ses_last'),
      seen.ends,
    ]).toEqual([1, turnEnds, ends]);
  });
  it('keeps an unfinished event of exactly its cap until the service closes the stream', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, undefined, { maxBytes: 100 });
    const { seen } = watching(client, await client.service());
    await waitFor(() => seen.subscribed === 1);

    openCode.push('x'.repeat(100));
    openCode.endStreams();
    await waitFor(() => seen.ends.length === 1);

    expect(seen.ends).toEqual([[true, 'opencode GET /api/event: the stream closed']]);
  });
  it('ends, as subscribed, when the service closes the stream', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const { seen } = watching(client, await client.service());
    await waitFor(() => seen.subscribed === 1);

    openCode.endStreams();
    await waitFor(() => seen.ends.length === 1);

    expect(seen.ends).toEqual([[true, 'opencode GET /api/event: the stream closed']]);
  });
  it('ends, unsubscribed, when no server.connected comes within the timeout', async () => {
    const clock = handClock();
    const openCode = scripted(healthy(), { connected: false });
    const client = await clientFor(openCode, undefined, { schedule: clock.schedule });
    const { seen } = watching(client, await client.service());

    await waitFor(() => openCode.openStreams() === 1);
    // A heartbeat, then a turn end that shows the heartbeat was read: neither is a subscription.
    openCode.push(': heartbeat\n\n');
    openCode.push(turnEnd('ses_seen'));
    await waitFor(() => seen.turnEnds.length === 1);
    clock.fire(5_000);

    expect(seen.ends).toEqual([[false, 'opencode GET /api/event: no subscription within 5000 ms']]);
    expect([seen.subscribed, seen.turnEnds]).toEqual([0, ['ses_seen']]);
  });
  it('ends, unsubscribed, when the service refuses the stream', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const service = await client.service();
    openCode.stop();

    const { seen } = watching(client, service);
    await waitFor(() => seen.ends.length === 1);

    expect(seen.ends[0]?.[0]).toBe(false);
  });
  it('ends, unsubscribed, naming the status, when the stream is answered 401', async () => {
    const openCode = scripted(healthy(), { eventStatus: 401 });
    const client = await clientFor(openCode);
    const { seen } = watching(client, await client.service());

    await waitFor(() => seen.ends.length === 1);

    expect(seen.ends).toEqual([[false, 'opencode GET /api/event: HTTP 401']]);
  });
  it('ends, as subscribed, after the silence limit without a byte, each byte setting it again', async () => {
    const clock = handClock();
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, undefined, { schedule: clock.schedule });
    const { seen } = watching(client, await client.service());
    await waitFor(() => seen.subscribed === 1);

    openCode.push(': heartbeat\n\n');
    await waitFor(() => clock.timers.filter((timer) => timer.waitMs === 45_000).length === 2);
    const setAgain = clock.timers
      .filter((timer) => timer.waitMs === 45_000)
      .map((timer) => timer.cancelled);
    clock.fire(45_000);

    expect(setAgain).toEqual([true, false]);
    expect(seen.ends).toEqual([[true, 'opencode GET /api/event: no bytes within 45000 ms']]);
  });
  it('ends the stream at close, and refuses a later watch', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const service = await client.service();
    const { seen } = watching(client, service);
    await waitFor(() => seen.subscribed === 1);

    client.close();
    const later = watching(client, service);
    await waitFor(() => later.seen.ends.length === 1);
    await waitFor(() => openCode.openStreams() === 0);

    expect(seen.ends).toEqual([[true, 'opencode GET /api/event: the client is closed']]);
    expect(later.seen.ends).toEqual([[false, 'opencode GET /api/event: the client is closed']]);
    expect(openCode.streamsOpened()).toBe(1);
    expect(openCode.openStreams()).toBe(0);
  });
  it('reports nothing after the unwatch, and leaves no timer of its own', async () => {
    const clock = handClock();
    const openCode = scripted(healthy());
    const client = await clientFor(openCode, undefined, { schedule: clock.schedule });
    const { seen, unwatch } = watching(client, await client.service());
    await waitFor(() => seen.subscribed === 1);

    unwatch();
    openCode.push(turnEnd('ses_a'));
    openCode.endStreams();
    await waitFor(() => openCode.openStreams() === 0);

    expect(seen).toEqual({ subscribed: 1, turnEnds: [], ends: [] });
    expect(clock.timers.filter((timer) => !timer.cancelled)).toEqual([]);
  });
  it('reports no event after an unwatch made while it reads one chunk', async () => {
    const openCode = scripted(healthy());
    const client = await clientFor(openCode);
    const service = await client.service();
    const turnEnds: string[] = [];
    let subscribed = false;
    const unwatch = client.watch(service, {
      onSubscribed: async () => {
        subscribed = true;
      },
      onTurnEnd: async (session) => {
        turnEnds.push(session);
        unwatch();
      },
      onEnd: () => {},
    });
    await waitFor(() => subscribed);

    openCode.push(`${turnEnd('ses_a')}${turnEnd('ses_b')}`);
    await waitFor(() => turnEnds.length > 0);
    await waitFor(() => openCode.openStreams() === 0);

    expect(turnEnds).toEqual(['ses_a']);
  });
  it('reports a turn end that comes before server.connected, and no subscription for it', async () => {
    const openCode = scripted(healthy(), { connected: false });
    const client = await clientFor(openCode);
    const { seen, unwatch } = watching(client, await client.service());
    await waitFor(() => openCode.openStreams() === 1);

    openCode.push(turnEnd('ses_a'));
    await waitFor(() => seen.turnEnds.length === 1);
    unwatch();

    expect([seen.subscribed, seen.turnEnds]).toEqual([0, ['ses_a']]);
  });
});
