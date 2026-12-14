import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { serveStandInDaemon } from './standInDaemon';

// A stand-in daemon on a free port answers each case; the client is the real one.
describe('The daemon client', () => {
  let directory: string;
  let answer: () => Response | Promise<Response>;
  // The authorization header of every request the stand-in received, and how each was sent.
  let received: (string | null)[];
  let sent: { method: string; contentType: string | null; body: string }[];
  const server = serveStandInDaemon(async (request) => {
    received.push(request.headers.get('authorization'));
    sent.push({
      method: request.method,
      contentType: request.headers.get('content-type'),
      body: await request.text(),
    });
    return answer();
  });
  const token = `rpo_${'A'.repeat(43)}`;

  const createClient = () => new DaemonClient(directory, server.port ?? 0, '1.2.3');

  // An agent token, built at run time so no scan sees one whole: `rpl_` and 43 base64url characters
  // (ADR 0002) for the length 43.
  const agentToken = (length: number) => ['rpl', `${'B'.repeat(length - 1)}-`].join('_');

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-client-'));
    received = [];
    sent = [];
    await writeFile(join(directory, 'operator.token'), `${token}\n${server.port}\n`);
  });

  afterEach(async () => {
    mock.restore();
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    ['above', 1],
    ['below', -1],
  ])('sends nothing when the file names a port %s the one it aims at', async (_case, offset) => {
    answer = () => Response.json({ agents: [] });
    const recorded = (server.port ?? 0) + offset;
    await writeFile(join(directory, 'operator.token'), `${token}\n${recorded}\n`);

    const send = createClient().listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon on ${directory} started on port ${recorded}, not ${server.port}: nothing was sent. Set RIPPLE_PORT=${recorded}, or restart the daemon on port ${server.port}.`,
    });
    expect(received).toEqual([]);
  });

  it('sends nothing when it aims at port 0, and names only the recorded port', async () => {
    const send = new DaemonClient(directory, 0, '1.2.3').listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon on ${directory} started on port ${server.port}, not 0: nothing was sent. Set RIPPLE_PORT=${server.port}.`,
    });
    expect(received).toEqual([]);
  });

  it('sends the new token when the daemon restarted on the same port', async () => {
    answer = () => Response.json({ agents: [] });
    const client = createClient();
    await client.listAgents();
    const restarted = `rpo_${'B'.repeat(43)}`;
    await writeFile(join(directory, 'operator.token'), `${restarted}\n${server.port}\n`);

    await client.listAgents();

    expect(received).toEqual([`Bearer ${token}`, `Bearer ${restarted}`]);
  });

  it('reads the file again at every send, so a daemon restarted on another port gets nothing', async () => {
    answer = () => Response.json({ agents: [] });
    const client = createClient();
    await client.listAgents();
    const restarted = `rpo_${'B'.repeat(43)}`;
    const recorded = (server.port ?? 0) + 1;
    await writeFile(join(directory, 'operator.token'), `${restarted}\n${recorded}\n`);

    const send = client.listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon on ${directory} started on port ${recorded}, not ${server.port}: nothing was sent. Set RIPPLE_PORT=${recorded}, or restart the daemon on port ${server.port}.`,
    });
    expect(received).toEqual([`Bearer ${token}`]);
  });

  it('opens a new connection for each request, so a listener that kept the old one sees no new token', async () => {
    const restarted = `rpo_${'B'.repeat(43)}`;
    const firstSaw: string[] = [];
    const body = '{"agents":[]}';
    const first = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        data: (socket, data) => {
          firstSaw.push(/authorization: (.+)\r\n/i.exec(data.toString())?.[1] ?? '');
          socket.write(
            `HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n${body}`,
          );
        },
      },
    });
    const port = first.port;
    await writeFile(join(directory, 'operator.token'), `${token}\n${port}\n`);
    const client = new DaemonClient(directory, port, '1.2.3');
    await client.listAgents();
    first.stop(false);
    const secondSaw: (string | null)[] = [];
    const second = Bun.serve({
      hostname: '127.0.0.1',
      port,
      fetch: (request) => {
        secondSaw.push(request.headers.get('authorization'));
        return Response.json({ agents: [] });
      },
    });
    await writeFile(join(directory, 'operator.token'), `${restarted}\n${port}\n`);

    try {
      await client.listAgents();
    } finally {
      first.stop(true);
      await second.stop(true);
    }

    expect(firstSaw).toEqual([`Bearer ${token}`]);
    expect(secondSaw).toEqual([`Bearer ${restarted}`]);
  });

  it.each([
    ['the token alone, as an older daemon writes it', `${token}\n`],
    ['a second line that is not a port', `${token}\nabc\n`],
    ['an empty second line', `${token}\n\n`],
  ])('sends nothing when the file holds %s', async (_case, text) => {
    answer = () => Response.json({ agents: [] });
    await writeFile(join(directory, 'operator.token'), text);

    const send = createClient().listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon on ${directory} did not record its port: nothing was sent. Restart the daemon with this binary: stop ripple serve, then start it again.`,
    });
    expect(received).toEqual([]);
  });

  it('says no daemon runs on the data directory when it holds no token file, sending nothing', async () => {
    await rm(join(directory, 'operator.token'));

    const send = createClient().listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 3,
      message: `No Ripple daemon is running on ${directory}. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.`,
    });
    expect(received).toEqual([]);
  });

  it('names the path when the token file cannot be read, sending nothing', async () => {
    const path = join(directory, 'operator.token');
    await rm(path);
    await mkdir(path);

    const send = createClient().listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringMatching(new RegExp(`^Cannot read ${path}: .*EISDIR`)),
    });
    expect(received).toEqual([]);
  });

  it("sends a command's arguments as a JSON body, and a reading with no body", async () => {
    answer = () => Response.json({ name: 'builder-1', token: agentToken(43), agents: [] });

    await createClient().addAgent('builder-1');
    await createClient().listAgents();

    expect(sent).toEqual([
      { method: 'POST', contentType: 'application/json', body: '{"name":"builder-1"}' },
      { method: 'GET', contentType: null, body: '' },
    ]);
  });

  // No Ripple daemon answers this status: a later version could.
  it('refuses an agent status that Ripple does not know', async () => {
    answer = () => Response.json({ agents: [{ name: 'a', status: 'paused', waiting: false }] });

    const listing = createClient().listAgents();

    await expect(listing).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
    });
  });

  it('refuses a hook with neither run nor decide', async () => {
    answer = () =>
      Response.json({ hooks: [{ name: 'scan', on: 'send', tell_sender: true, default: false }] });

    const listing = createClient().listHooks();

    await expect(listing).rejects.toEqual(
      new CommandFailure(
        `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
        1,
      ),
    );
  });

  it('refuses a command hook without its timeout', async () => {
    const hook = {
      name: 'scan',
      on: 'send',
      tell_sender: true,
      default: false,
      run: ['/bin/scan'],
    };
    const failures: unknown[] = [];
    for (const partial of [{ on_failure: 'open' }, {}]) {
      answer = () => Response.json({ hooks: [{ ...hook, ...partial }] });
      failures.push(
        await createClient()
          .listHooks()
          .catch((error: unknown) => error),
      );
    }

    expect(failures).toEqual(
      [1, 2].map(
        () =>
          new CommandFailure(
            `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
            1,
          ),
      ),
    );
  });

  it('refuses an answer that is not a Ripple body, whatever its status', async () => {
    const answers = [
      () => new Response('<html>', { status: 200 }),
      // A body the command could read, but a status that is not a success.
      () => Response.json({ agents: [] }, { status: 500 }),
    ];

    const failures: unknown[] = [];
    for (const makeAnswer of answers) {
      answer = makeAnswer;
      failures.push(
        await createClient()
          .listAgents()
          .catch((error: unknown) => error),
      );
    }

    expect(failures).toMatchObject([
      {
        exitCode: 1,
        message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
      },
      {
        exitCode: 1,
        message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 500 without a Ripple body.`,
      },
    ]);
  });

  it('names the real status when a success lacks a field the command reads', async () => {
    answer = () => Response.json({ name: 'builder-1' }, { status: 201 });

    const adding = createClient().addAgent('builder-1');

    await expect(adding).rejects.toEqual(
      new CommandFailure(
        `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 201 without a Ripple body.`,
        1,
      ),
    );
  });

  it('stops a request when its signal aborts, as an abort rather than an unreachable daemon', async () => {
    answer = () => new Promise<Response>(() => {});
    const stop = new AbortController();
    const send = createClient().messagesAfter(Maybe.none(), stop.signal);

    stop.abort();
    const failure = await send.catch((error: unknown) => error);

    expect(failure).not.toBeInstanceOf(CommandFailure);
    expect(failure).toMatchObject({ name: 'AbortError' });
  });

  it('stops a request whose signal aborts while the body is still arriving, as an abort', async () => {
    const bodyReadStarted = Promise.withResolvers<void>();
    // A stubbed fetch answers at once with a body that never ends and errors when the signal
    // aborts, as fetch's own body does; its pull shows the client has started to read it.
    const answerWithEndlessBody = async (_url: unknown, init?: RequestInit) => {
      const body = new ReadableStream(
        {
          start: (stream) =>
            init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason)),
          pull: () => bodyReadStarted.resolve(),
        },
        { highWaterMark: 0 },
      );
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    };
    spyOn(globalThis, 'fetch').mockImplementation(
      Object.assign(answerWithEndlessBody, { preconnect: fetch.preconnect }),
    );
    const stop = new AbortController();
    const send = createClient().messagesAfter(Maybe.none(), stop.signal);
    await bodyReadStarted.promise;

    stop.abort();
    const failure = await send.catch((error: unknown) => error);

    expect(failure).not.toBeInstanceOf(CommandFailure);
    expect(failure).toMatchObject({ name: 'AbortError' });
  });

  // A daemon that stopped without deleting its file, as after a crash: the file names its port.
  const unreachablePort = async () => {
    const stopped = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const port = stopped.port ?? 0;
    await stopped.stop(true);
    await writeFile(join(directory, 'operator.token'), `${token}\n${port}\n`);
    return port;
  };

  it('names an unreachable daemon, exit 3, for a request whose signal has not aborted', async () => {
    const port = await unreachablePort();

    const send = new DaemonClient(directory, port, '1.2.3').messagesAfter(
      Maybe.none(),
      new AbortController().signal,
    );

    await expect(send).rejects.toMatchObject({
      exitCode: 3,
      message: `Cannot reach the Ripple daemon at http://127.0.0.1:${port}. Start it with ripple serve.`,
    });
  });

  it('names an unreachable daemon, exit 3, for a request without a signal', async () => {
    const port = await unreachablePort();

    const send = new DaemonClient(directory, port, '1.2.3').listAgents();

    await expect(send).rejects.toMatchObject({
      exitCode: 3,
      message: `Cannot reach the Ripple daemon at http://127.0.0.1:${port}. Start it with ripple serve.`,
    });
  });

  const hungDaemon = `The Ripple daemon at http://127.0.0.1:${server.port} did not answer within 0.05 s. Restart ripple serve.`;

  it('gives a release the time of its hooks, 60 s, and every other request 10 s', async () => {
    answer = () => Response.json({ id: 'msg_x', state: 'unread' });
    const timeouts = spyOn(AbortSignal, 'timeout');
    const client = createClient();

    await client.releaseHold('msg_x');
    await client.rejectHold('msg_x').catch(() => {});

    expect(timeouts.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([60_000, 10_000]);
  });

  it('stops a request the daemon never answers after its timeout, exit 3', async () => {
    answer = () => new Promise<Response>(() => {});

    const send = new DaemonClient(directory, server.port ?? 0, '1.2.3', 0.05).rotateAgent('a');

    await expect(send).rejects.toMatchObject({ exitCode: 3, message: hungDaemon });
  });

  it('stops a request whose signal has not aborted after its timeout, exit 3', async () => {
    answer = () => new Promise<Response>(() => {});
    const client = new DaemonClient(directory, server.port ?? 0, '1.2.3', 0.05);

    const send = client.messagesAfter(Maybe.none(), new AbortController().signal);

    await expect(send).rejects.toMatchObject({ exitCode: 3, message: hungDaemon });
  });

  it('stops a request whose body never ends after its timeout, exit 3', async () => {
    answer = () =>
      new Response(new ReadableStream({ start: (stream) => stream.enqueue('{') }), {
        headers: { 'content-type': 'application/json' },
      });

    const send = new DaemonClient(directory, server.port ?? 0, '1.2.3', 0.05).listAgents();

    await expect(send).rejects.toMatchObject({ exitCode: 3, message: hungDaemon });
  });

  it('refuses an answer that is not a Ripple body for a request whose signal has not aborted', async () => {
    answer = () => new Response('<html>', { status: 200 });

    const send = createClient().messagesAfter(Maybe.none(), new AbortController().signal);

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
    });
  });

  it.each([
    ['add', (client: DaemonClient) => client.addAgent('builder-1')],
    ['rotate', (client: DaemonClient) => client.rotateAgent('builder-1')],
  ])('gives the token of an agent the daemon answered to %s', async (_route, issue) => {
    answer = () => Response.json({ token: agentToken(43) }, { status: 201 });

    const issued = await issue(createClient());

    expect(issued).toBe(agentToken(43));
  });

  const escapeCharacter = String.fromCharCode(27);
  it.each([
    ['one character short', agentToken(42)],
    ['one character long', agentToken(44)],
    ['a variable a harness expands', ['$', '{SOME_VAR}'].join('')],
    ['an environment reference OpenCode expands', '{env:SOME_VAR}'],
    ['a file reference OpenCode expands', '{file:~/x}'],
    ['an operator token', `rpo_${'B'.repeat(43)}`],
    ['a token and a line feed', `${agentToken(43)}\n`],
    ['a token and an escape', `${agentToken(43)}${escapeCharacter}`],
    ['a token and a space', `${agentToken(43)} `],
    ['empty text', ''],
    ['a number', 42],
    ['null', null],
    ['no token at all', undefined],
  ])('refuses as no Ripple answer a token that is %s, for add and rotate', async (_case, token) => {
    answer = () => Response.json({ token }, { status: 201 });

    const failures = [
      await createClient()
        .addAgent('builder-1')
        .catch((error: unknown) => error),
      await createClient()
        .rotateAgent('builder-1')
        .catch((error: unknown) => error),
    ];

    const refusal = new CommandFailure(
      `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 201 without a Ripple body.`,
      1,
    );
    expect(failures).toEqual([refusal, refusal]);
  });

  it('prints the message and the version a daemon answered as one line, each control escaped', async () => {
    const withControls = ['Stop', 27, 'here', 13, 'now', 0x9b, 'and', 0x202e, 'end']
      .map((part) => (typeof part === 'number' ? String.fromCharCode(part) : part))
      .join('');
    const answers = [
      () =>
        Response.json(
          { error: { code: 'agent_name_taken', message: withControls } },
          { status: 409 },
        ),
      () =>
        Response.json(
          { error: { code: 'version_mismatch', daemon: withControls } },
          { status: 409 },
        ),
      () =>
        Response.json({ error: { code: 'agent_name_taken', message: 'Taken.' } }, { status: 409 }),
    ];

    const messages: unknown[] = [];
    for (const makeAnswer of answers) {
      answer = makeAnswer;
      messages.push(
        await createClient()
          .listAgents()
          .catch((error: unknown) => (error as CommandFailure).message),
      );
    }

    const shown = 'Stop\\u001bhere\\u000dnow\\u009band\\u202eend';
    expect(messages).toEqual([
      shown,
      `This ripple is 1.2.3, but the daemon at http://127.0.0.1:${server.port} runs ${shown}. Restart the daemon with this binary: stop ripple serve, then start it again.`,
      'Taken.',
    ]);
  });
});
