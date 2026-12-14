import { afterEach, beforeEach, describe, expect, it, jest, type Mock, spyOn } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';
import type { HerdrHint } from '@/wake/infrastructure/adapters/herdr/HerdrHints';
import {
  isOverLineCap,
  SocketHerdrClient,
} from '@/wake/infrastructure/adapters/herdr/SocketHerdrClient';
import {
  hangUp,
  noAnswer,
  rawLine,
  rawText,
  type ScriptedHerdr,
  startScriptedHerdr as startHerdr,
} from '@/wake/tests/fakes/ScriptedHerdr';

const always = () => true;

let herdr: ScriptedHerdr | undefined;
afterEach(() => {
  jest.useRealTimers();
  herdr?.stop();
  herdr = undefined;
});

const hintIn = (socket: string): HerdrHint => ({ pane: 'w1:p2', socket: Maybe.some(socket) });

const waitFor = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

const watching = (client: SocketHerdrClient, socket: string) => {
  const seen = { statuses: [] as string[], subscribed: 0, ended: 0 };
  const unwatch = client.watch(hintIn(socket), {
    onStatus: (status) => {
      seen.statuses.push(status);
    },
    onSubscribed: () => {
      seen.subscribed++;
    },
    onEnd: () => {
      seen.ended++;
    },
  });
  return { seen, unwatch };
};

const subscribed = { result: { type: 'subscription_started' } };
const idleEvent = {
  event: 'pane.agent_status_changed',
  data: { pane_id: 'w1:p2', agent_status: 'idle' },
};

describe('The Herdr socket client', () => {
  it("asks Herdr for the pane and returns its agent's status", async () => {
    herdr = startHerdr(() => ({
      result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' } },
    }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const status = await client.status(hintIn(herdr.path));

    expect(status).toBe('idle');
    expect(herdr.requests).toEqual([
      { id: 'ripple', method: 'pane.get', params: { pane_id: 'w1:p2' } },
    ]);
  });
  it('types the text into the pane with agent.prompt', async () => {
    herdr = startHerdr(() => ({ result: { type: 'agent_prompted' } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    await client.prompt(hintIn(herdr.path), '<ripple>1 new message for builder.</ripple>', always);

    expect(herdr.requests.map(({ method, params }) => ({ method, params }))).toEqual([
      {
        method: 'agent.prompt',
        params: { target: 'w1:p2', text: '<ripple>1 new message for builder.</ripple>' },
      },
    ]);
  });
  it('rejects with the code of an error Herdr answers', async () => {
    herdr = startHerdr(() => ({ error: { code: 'agent_blocked', message: 'agent is blocked' } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const prompting = client.prompt(hintIn(herdr.path), 'text', always);

    await expect(prompting).rejects.toThrow('herdr agent.prompt: agent_blocked: agent is blocked');
  });
  it('reports the status changes of a watched pane until the watch is closed', async () => {
    herdr = startHerdr(() => ({ result: { type: 'subscription_started' } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');
    const statuses: string[] = [];

    const unwatch = client.watch(hintIn(herdr.path), {
      onStatus: (status) => {
        statuses.push(status);
      },
      onSubscribed: () => undefined,
      onEnd: () => undefined,
    });
    await waitFor(() => herdr?.requests.length === 1);
    herdr.push({
      event: 'pane.agent_status_changed',
      data: { pane_id: 'w1:p2', workspace_id: 'w1', agent_status: 'idle' },
    });
    await waitFor(() => statuses.length === 1);
    unwatch();

    expect(statuses).toEqual(['idle']);
    expect(JSON.parse(JSON.stringify(herdr.requests[0]))).toMatchObject({
      method: 'events.subscribe',
      params: { subscriptions: [{ type: 'pane.agent_status_changed', pane_id: 'w1:p2' }] },
    });
  });
  it('settles a call on its first answer, and ignores a second one', async () => {
    const answer = (status: string) =>
      JSON.stringify({ id: 'ripple', result: { pane: { agent_status: status } } });
    herdr = startHerdr(() => rawLine(`${answer('idle')}\n${answer('working')}`));
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000);

    const status = await client.status(hintIn(herdr.path));
    await waitFor(() => herdr?.openConnections() === 0);

    expect(status).toBe('idle');
    expect(herdr.openConnections()).toBe(0);
  });
  it('reports the subscription answer once, and keeps reporting status changes past the call timeout', async () => {
    herdr = startHerdr(({ method }) => (method === 'pane.get' ? noAnswer : subscribed));
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 50);

    const { seen, unwatch } = watching(client, herdr.path);
    await waitFor(() => seen.subscribed === 1);
    await expect(client.status(hintIn(herdr.path))).rejects.toThrow('no answer within 50 ms');
    herdr.push(idleEvent);
    await waitFor(() => seen.statuses.length === 1);
    unwatch();
    await waitFor(() => herdr?.openConnections() === 0);

    expect(seen).toEqual({ statuses: ['idle'], subscribed: 1, ended: 0 });
    expect(herdr.openConnections()).toBe(0);
  });
  it('ends a watch whose connection Herdr closes, once', async () => {
    herdr = startHerdr(() => subscribed);
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000);
    const { seen } = watching(client, herdr.path);
    await waitFor(() => seen.subscribed === 1);

    herdr.stop();
    await waitFor(() => seen.ended > 0);

    expect(seen.ended).toBe(1);
  });
  it('ends a watch whose subscription Herdr refuses, and reports nothing after it', async () => {
    const refusal = JSON.stringify({ id: 'ripple', error: { code: 'invalid', message: 'no' } });
    herdr = startHerdr(() => rawLine(`${refusal}\n${JSON.stringify(idleEvent)}`));
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000);

    const { seen } = watching(client, herdr.path);
    await waitFor(() => seen.ended > 0);
    await waitFor(() => herdr?.openConnections() === 0);

    expect(seen).toEqual({ statuses: [], subscribed: 0, ended: 1 });
    expect(herdr.openConnections()).toBe(0);
  });
  it('ends a watch that receives a line that is not JSON', async () => {
    herdr = startHerdr(() => subscribed);
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000);
    const { seen } = watching(client, herdr.path);
    await waitFor(() => seen.subscribed === 1);

    herdr.push('not json');
    await waitFor(() => seen.ended > 0);

    expect(seen.ended).toBe(1);
  });
  it('ends every open connection when closed, failing the calls in flight', async () => {
    herdr = startHerdr(({ method }) => (method === 'pane.get' ? noAnswer : subscribed));
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000);
    const { seen } = watching(client, herdr.path);
    await waitFor(() => seen.subscribed === 1);
    const asking = client.status(hintIn(herdr.path)).catch((error: Error) => error.message);
    await waitFor(() => herdr?.requests.length === 2);

    client.close();
    await waitFor(() => herdr?.openConnections() === 0);

    expect(await asking).toBe('herdr pane.get: the client is closed');
    expect(seen.ended).toBe(1);
    expect(herdr.openConnections()).toBe(0);
  });
  it('fails every call after close at once, without connecting', async () => {
    herdr = startHerdr(() => subscribed);
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000);
    client.close();

    const asking = client.status(hintIn(herdr.path)).catch((error: Error) => error.message);
    const { seen } = watching(client, herdr.path);
    await waitFor(() => seen.ended > 0);

    expect(await asking).toBe('herdr pane.get: the client is closed');
    expect(seen.ended).toBe(1);
    expect(herdr.connectionsOpened()).toBe(0);
  });
  it('reports the status as unknown when Herdr answers without the pane', async () => {
    herdr = startHerdr(() => ({ result: { type: 'pane_info' } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const status = await client.status(hintIn(herdr.path));

    expect(status).toBe('unknown');
  });
  it.each(['idle', 'working', 'blocked', 'done'])(
    'reports the status %s as it is',
    async (name) => {
      herdr = startHerdr(() => ({ result: { pane: { agent_status: name } } }));
      const client = new SocketHerdrClient('/nowhere/herdr.sock');

      expect(await client.status(hintIn(herdr.path))).toBe(name);
    },
  );
  it('reports a status it does not know as unknown', async () => {
    herdr = startHerdr(() => ({ result: { pane: { agent_status: 'sleeping' } } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    expect(await client.status(hintIn(herdr.path))).toBe('unknown');
  });
  it('reads a character whose bytes Herdr writes in two parts', async () => {
    const path = `${tmpdir()}/herdr-utf8-${crypto.randomUUID().slice(0, 8)}.sock`;
    const bytes = new TextEncoder().encode(
      `${JSON.stringify({ id: 'ripple', error: { code: 'bad', message: 'café' } })}\n`,
    );
    const cut = bytes.indexOf(0xc3) + 1;
    const server = Bun.listen({
      unix: path,
      socket: {
        data(socket) {
          socket.write(bytes.slice(0, cut));
          setTimeout(() => socket.write(bytes.slice(cut)), 20);
        },
      },
    });
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    try {
      await expect(client.status(hintIn(path))).rejects.toThrow('herdr pane.get: bad: café');
    } finally {
      server.stop(true);
    }
  });
  it('reads an answer that arrives in several pieces, after a blank line', async () => {
    // Under the 64 KiB cap of a line, and still longer than one read of the socket.
    const filler = 'x'.repeat(60_000);
    herdr = startHerdr(() =>
      rawLine(
        `\n${JSON.stringify({ id: 'ripple', result: { filler, pane: { agent_status: 'done' } } })}`,
      ),
    );
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const status = await client.status(hintIn(herdr.path));

    expect(status).toBe('done');
  });
  it('reads an answer whose line Herdr writes in two parts, 20 ms apart', async () => {
    const path = `${tmpdir()}/herdr-split-${crypto.randomUUID().slice(0, 8)}.sock`;
    const line = `${JSON.stringify({ id: 'ripple', result: { pane: { agent_status: 'done' } } })}\n`;
    const server = Bun.listen({
      unix: path,
      socket: {
        data(socket) {
          socket.write(line.slice(0, 10));
          setTimeout(() => socket.write(line.slice(10)), 20);
        },
      },
    });
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    try {
      expect(await client.status(hintIn(path))).toBe('done');
    } finally {
      server.stop(true);
    }
  });
  it("reports only the watched pane's status changes", async () => {
    herdr = startHerdr(() => subscribed);
    const client = new SocketHerdrClient('/nowhere/herdr.sock');
    const { seen, unwatch } = watching(client, herdr.path);
    await waitFor(() => seen.subscribed === 1);

    herdr.push({ event: 'pane.output', data: { pane_id: 'w1:p2', agent_status: 'working' } });
    herdr.push({
      event: 'pane.agent_status_changed',
      data: { pane_id: 'w1:p3', agent_status: 'working' },
    });
    herdr.push({ event: 'pane.agent_status_changed', data: { pane_id: 'w1:p2' } });
    herdr.push({ event: 'pane.agent_status_changed' });
    herdr.push(idleEvent);
    await waitFor(() => seen.statuses.length > 0);
    unwatch();

    expect(seen).toEqual({ statuses: ['idle'], subscribed: 1, ended: 0 });
  });
  it('ends a connection that opens after its call has failed, and sends nothing on it', async () => {
    herdr = startHerdr(() => noAnswer);
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const asking = client.status(hintIn(herdr.path));
    client.close();
    await expect(asking).rejects.toThrow('the client is closed');
    await waitFor(() => herdr?.connectionsOpened() === 1 && herdr.openConnections() === 0);

    expect(herdr.openConnections()).toBe(0);
    expect(herdr.requests).toEqual([]);
  });
  it('ends a watch whose status callback throws, and leaves no connection open', async () => {
    herdr = startHerdr(() => subscribed);
    const client = new SocketHerdrClient('/nowhere/herdr.sock');
    let ended = 0;
    client.watch(hintIn(herdr.path), {
      onStatus: () => {
        throw new Error('the notifier failed');
      },
      onSubscribed: () => herdr?.push(idleEvent),
      onEnd: () => {
        ended++;
      },
    });

    await waitFor(() => ended > 0 && herdr?.openConnections() === 0);

    expect(ended).toBe(1);
    expect(herdr.openConnections()).toBe(0);
  });
  it('waits 5 seconds for an answer by default', async () => {
    herdr = startHerdr(() => noAnswer);
    jest.useFakeTimers();
    const { seen } = watching(new SocketHerdrClient('/nowhere/herdr.sock'), herdr.path);
    await ioUntil(() => herdr?.requests.length === 1);

    jest.advanceTimersByTime(4_999);
    const endedBefore = seen.ended;
    jest.advanceTimersByTime(1);

    expect(endedBefore).toBe(0);
    expect(seen.ended).toBe(1);
  });
  it("uses Herdr's default socket when the agent sent none", async () => {
    herdr = startHerdr(() => ({
      result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'done' } },
    }));
    const client = new SocketHerdrClient(herdr.path);

    const status = await client.status({ pane: 'w1:p2', socket: Maybe.none() });

    expect(status).toBe('done');
  });
});

// Every Herdr call settles exactly once and leaves no timer or connection behind, and a watch ends
// only after watch() has returned: one row per first line Herdr can send, per behaviour, per
// connect, under fake timers. An answer after the timeout cannot reach the client, which has ended
// the connection; the guard against a line after the end is pinned by 'ends a watch whose
// subscription Herdr refuses, and reports nothing after it'.
type Row = {
  name: string;
  answer?: () => unknown;
  connect?: 'no file' | 'empty path' | 'closed client';
  status: { is: string } | { fails: string };
  watch: 'subscribed' | 'ended';
};
const line = (text: string) => () => rawLine(text);
const rows: Row[] = [
  {
    name: 'a valid answer',
    answer: line('{"id":"ripple","result":{"pane":{"agent_status":"idle"}}}'),
    status: { is: 'idle' },
    watch: 'subscribed',
  },
  {
    name: 'an error answer',
    answer: line('{"id":"ripple","error":{"code":"invalid","message":"no"}}'),
    status: { fails: 'herdr pane.get: invalid: no' },
    watch: 'ended',
  },
  ...['null', '42', '"x"', '[]'].map(
    (text): Row => ({
      name: `${text} as the answer`,
      answer: line(text),
      status: { fails: 'herdr pane.get: answer is not a JSON object' },
      watch: 'ended',
    }),
  ),
  ...['{}', '{"error":null}', '{"constructor":1}'].map(
    (text): Row => ({
      name: `${text} as the answer`,
      answer: line(text),
      status: { is: 'unknown' },
      watch: 'subscribed',
    }),
  ),
  {
    name: '{"error":{}} as the answer',
    answer: line('{"error":{}}'),
    status: { fails: 'herdr pane.get: error: no message' },
    watch: 'ended',
  },
  {
    name: 'a line that is not JSON',
    answer: line('not json'),
    status: { fails: 'herdr pane.get: answer is not JSON' },
    watch: 'ended',
  },
  {
    name: 'no answer',
    answer: () => noAnswer,
    status: { fails: 'herdr pane.get: no answer within 5000 ms' },
    watch: 'ended',
  },
  {
    name: 'a hang-up',
    answer: () => hangUp,
    status: { fails: 'herdr pane.get: closed without an answer' },
    watch: 'ended',
  },
  {
    name: 'no file at the path',
    connect: 'no file',
    status: { fails: 'herdr pane.get: refused /nowhere/herdr.sock: nothing is there' },
    watch: 'ended',
  },
  {
    name: 'an empty path',
    connect: 'empty path',
    // Bun's own wording follows; the watch row shows the failure comes after watch() returns.
    status: { fails: 'herdr pane.get: ' },
    watch: 'ended',
  },
  {
    name: 'a client already closed',
    connect: 'closed client',
    answer: () => subscribed,
    status: { fails: 'herdr pane.get: the client is closed' },
    watch: 'ended',
  },
];

const socketFor = (row: Row) => {
  if (row.connect === 'no file') {
    return '/nowhere/herdr.sock';
  }
  if (row.connect === 'empty path') {
    return '';
  }
  herdr = startHerdr(row.answer ?? (() => noAnswer));
  return herdr.path;
};

const arrange = (row: Row) => {
  const socket = socketFor(row);
  const client = new SocketHerdrClient('/nowhere/herdr.sock');
  if (row.connect === 'closed client') {
    client.close();
  }
  return { client, socket };
};

// Lets the sockets' I/O run under fake timers, until the condition holds.
const ioUntil = async (condition: () => boolean) => {
  for (let turn = 0; turn < 50_000 && !condition(); turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

// The timers a call arms before it returns: the client arms its own there, and jest.getTimerCount()
// would also count a timer that another test file's leftover work arms meanwhile (#461).
const armedBy = <Result>(call: () => Result) => {
  const arming = spyOn(globalThis, 'setTimeout');
  try {
    return { result: call(), timers: arming.mock.results.map(({ value }) => value) };
  } finally {
    arming.mockRestore();
  }
};

// The no-answer row waits for its request, then moves the clock past the timeout.
const letTheTimeoutPass = async (row: Row) => {
  if ('fails' in row.status && row.status.fails.includes('no answer within')) {
    await ioUntil(() => herdr?.requests.length === 1);
    jest.advanceTimersByTime(5_000);
  }
};

describe('Every Herdr call', () => {
  let clearing: Mock<typeof clearTimeout>;
  const uncleared = (timers: unknown[]) =>
    timers.filter((timer) => !clearing.mock.calls.some(([cleared]) => cleared === timer));
  beforeEach(() => {
    jest.useFakeTimers();
    clearing = spyOn(globalThis, 'clearTimeout');
  });
  afterEach(() => {
    clearing.mockRestore();
  });
  for (const row of rows) {
    it(`settles a status check on ${row.name}, leaving no timer or connection`, async () => {
      const { client, socket } = arrange(row);
      let outcome = '';

      const { result: asking, timers } = armedBy(() =>
        client.status(hintIn(socket)).then(
          (status) => {
            outcome = `is ${status}`;
          },
          (error: Error) => {
            outcome = `fails ${error.message}`;
          },
        ),
      );
      await letTheTimeoutPass(row);
      await ioUntil(() => outcome !== '');
      await asking;
      await ioUntil(() => herdr === undefined || herdr.openConnections() === 0);

      expect(outcome).toStartWith(
        'is' in row.status ? `is ${row.status.is}` : `fails ${row.status.fails}`,
      );
      expect(timers).toHaveLength(1);
      expect(uncleared(timers)).toEqual([]);
      expect(herdr?.openConnections() ?? 0).toBe(0);
    });
    it(`${row.watch === 'ended' ? 'ends' : 'subscribes'} a watch once on ${row.name}, leaving no timer or connection after its unwatch`, async () => {
      const { client, socket } = arrange(row);
      const seen: { returned: boolean; what: string }[] = [];
      let returned = false;

      const { result: unwatch, timers } = armedBy(() =>
        client.watch(hintIn(socket), {
          onStatus: () => undefined,
          onSubscribed: () => seen.push({ returned, what: 'subscribed' }),
          onEnd: () => seen.push({ returned, what: 'ended' }),
        }),
      );
      returned = true;
      await letTheTimeoutPass(row);
      await ioUntil(() => seen.length > 0);
      unwatch();
      await ioUntil(() => herdr === undefined || herdr.openConnections() === 0);

      expect(seen).toEqual([{ returned: true, what: row.watch }]);
      expect(timers).toHaveLength(1);
      expect(uncleared(timers)).toEqual([]);
      expect(herdr?.openConnections() ?? 0).toBe(0);
    });
  }
});

// The socket a hint names, or the default one, is checked before any connection, as Claude Code's
// inbox socket is (ADR 0028): an absolute path, a socket and not a link to one, owned by the
// daemon's user. A refused path connects to nothing.
describe('The Herdr socket client choosing a socket', () => {
  let folder: string;
  const me = process.getuid?.() ?? -1;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-herdr-socket-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  const answering = () =>
    startHerdr(() => ({
      result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' } },
    }));

  it.each([
    ['a relative path', async () => 'herdr.sock', 'it is not an absolute path'],
    ['a missing path', async () => join(folder, 'missing.sock'), 'nothing is there'],
    [
      'a regular file',
      async () => {
        await writeFile(join(folder, 'file'), '');
        return join(folder, 'file');
      },
      'it is not a socket',
    ],
    [
      'a directory',
      async () => {
        await mkdir(join(folder, 'folder'));
        return join(folder, 'folder');
      },
      'it is not a socket',
    ],
    [
      'a symbolic link to a socket',
      async (socket: string) => {
        await symlink(socket, join(folder, 'link.sock'));
        return join(folder, 'link.sock');
      },
      'it is not a socket',
    ],
  ])('refuses %s and connects to nothing', async (_case, pathOf, reason) => {
    herdr = answering();
    const path = await pathOf(herdr.path);

    const checking = new SocketHerdrClient('/nowhere/herdr.sock', 1_000, me).status(hintIn(path));

    await expect(checking).rejects.toThrow(`herdr pane.get: refused ${path}: ${reason}`);
    expect(herdr.connectionsOpened()).toBe(0);
  });

  it("refuses a socket another user owns, the hint's and the default one alike", async () => {
    herdr = answering();
    const client = new SocketHerdrClient(herdr.path, 1_000, me + 1);

    const causes = await Promise.all(
      [hintIn(herdr.path), { pane: 'w1:p2', socket: Maybe.none<string>() }].map((hint) =>
        client.status(hint).then(
          () => 'connected',
          (error: Error) => error.message,
        ),
      ),
    );

    const refusal = `herdr pane.get: refused ${herdr.path}: it is not owned by user ${me + 1}`;
    expect(causes).toEqual([refusal, refusal]);
    expect(herdr.connectionsOpened()).toBe(0);
  });

  // Invariant: nothing is written to a pane for an agent its route has forgotten, at any await of
  // the send. `wanted` is asked after the socket check, which saves the connect, and in the open,
  // right before the write; each row is the answers the route gives, in that order.
  it.each([
    ['before the socket check', [false], false, 0],
    ['during the socket check', [false], false, 0],
    ['during the connect', [true, false], false, 1],
    ['after the write', [true, true], true, 1],
  ] as const)(
    'types the prompt only when the agent is forgotten %s if at all after the write',
    async (_when, answers, typed, connections) => {
      herdr = answering();
      const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000, me);
      let asked = 0;
      const wanted = () => answers[Math.min(asked++, answers.length - 1)] ?? false;

      const cause = await client.prompt(hintIn(herdr.path), 'Pointer.', wanted).then(
        () => 'typed',
        (error: Error) => error.message,
      );
      await waitFor(() => herdr?.openConnections() === 0);

      expect(cause).toBe(typed ? 'typed' : 'herdr agent.prompt: its hint was forgotten');
      expect(herdr.requests.some(({ method }) => method === 'agent.prompt')).toBe(typed);
      expect(herdr.connectionsOpened()).toBe(connections);
    },
  );

  it('connects to nothing when closed while it checks the socket', async () => {
    herdr = answering();
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 1_000, me);

    const asking = client.status(hintIn(herdr.path)).catch((error: Error) => error.message);
    client.close();
    const cause = await asking;
    // A barrier: a later call of another client connects after any the closed one could start.
    await new SocketHerdrClient('/nowhere/herdr.sock', 1_000, me).status(hintIn(herdr.path));

    expect(cause).toBe('herdr pane.get: the client is closed');
    expect(herdr.connectionsOpened()).toBe(1);
  });

  it('connects to a socket the user owns, named by the hint or by default', async () => {
    herdr = answering();
    const client = new SocketHerdrClient(herdr.path, 1_000, me);

    const statuses = [
      await client.status(hintIn(herdr.path)),
      await client.status({ pane: 'w1:p2', socket: Maybe.none() }),
    ];

    expect(statuses).toEqual(['idle', 'idle']);
    expect(herdr.connectionsOpened()).toBe(2);
  });
});

// Herdr's lines are capped, so a peer that never ends a line holds no more than the cap.
describe('The Herdr socket client reading a long line', () => {
  const cap = 64 * 1024;
  // An answer to pane.get whose line is exactly `length` characters long.
  const answerOf = (length: number) => {
    const shell = (pad: string) =>
      JSON.stringify({
        id: 'ripple',
        result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' }, pad },
      });
    return shell('x'.repeat(length - shell('').length));
  };

  it('holds a line of up to 64 KiB, and no more', () => {
    expect([isOverLineCap('x'.repeat(cap)), isOverLineCap('x'.repeat(cap + 1))]).toEqual([
      false,
      true,
    ]);
  });

  it('reads a line of exactly 64 KiB', async () => {
    const line = answerOf(cap);
    herdr = startHerdr(() => rawLine(line));

    const status = await new SocketHerdrClient('/nowhere/herdr.sock', 2_000).status(
      hintIn(herdr.path),
    );

    expect(line).toHaveLength(cap);
    expect(status).toBe('idle');
  });

  it.each([
    ['one character over 64 KiB with no line feed', () => rawText('x'.repeat(cap + 1))],
    ['a whole line one character over 64 KiB', () => rawLine(answerOf(cap + 1))],
  ])('fails on %s, and closes the connection', async (_case, answer) => {
    herdr = startHerdr(answer);

    const cause = await new SocketHerdrClient('/nowhere/herdr.sock', 2_000)
      .status(hintIn(herdr.path))
      .catch((error: Error) => error.message);
    await waitFor(() => herdr?.openConnections() === 0);

    expect(cause).toBe('herdr pane.get: answer line is over 65536 characters');
    expect(herdr.openConnections()).toBe(0);
  });

  it('ends a watch once when its peer streams far past the cap, and closes the connection', async () => {
    herdr = startHerdr(() => rawText('x'.repeat(cap * 4)));
    const client = new SocketHerdrClient('/nowhere/herdr.sock', 2_000);
    const { seen } = watching(client, herdr.path);

    await waitFor(() => seen.ended > 0 && herdr?.openConnections() === 0);

    expect([seen.ended, seen.subscribed]).toEqual([1, 0]);
    expect(herdr.openConnections()).toBe(0);
  });
});
