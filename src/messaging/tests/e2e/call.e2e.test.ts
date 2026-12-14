import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CommandResult,
  callOperatorApi,
  e2eTimeoutMs,
  type RunningDaemon,
  readOnceSettled,
  removeDataDirectory,
  settleDeadlineMs,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { tracked } from '@/shared/tests/spawnedChildren';
import { version } from '../../../../package.json' with { type: 'json' };

setDefaultTimeout(e2eTimeoutMs);

// `ripple call` as child processes against real daemons. Daemons: one shared, with
// `--wake in-session` for `news`, plus one for the test that stops a daemon and one for the test
// that kills one. Each `ripple call` is one connection; this file makes 44 of them.

const entryPoint = join(import.meta.dir, '..', '..', '..', 'main.ts');

// Every variable of the operator's own setup that `ripple call` reads, set or cleared by each
// call: the host's RIPPLE_TOKEN, hint variables or proxy never reach a test.
const isolatedVariables = [
  'RIPPLE_PORT',
  'RIPPLE_TOKEN',
  'HERDR_PANE_ID',
  'HERDR_SOCKET_PATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'HTTP_PROXY',
  'http_proxy',
  'ALL_PROXY',
  'all_proxy',
  'BUN_CONFIG_VERBOSE_FETCH',
] as const;

type CallOptions = {
  port: number;
  token?: string;
  stdin?: string;
  environment?: Partial<
    Record<(typeof isolatedVariables)[number] | 'NO_PROXY' | 'no_proxy', string>
  >;
};

// A call without a token runs with RIPPLE_TOKEN removed, not empty.
const environmentOf = ({ port, token, environment = {} }: CallOptions) => {
  const { RIPPLE_TOKEN: _host, ...isolated } = {
    ...process.env,
    ...Object.fromEntries(isolatedVariables.map((name) => [name, ''])),
    RIPPLE_PORT: String(port),
    ...environment,
  };
  return token === undefined ? isolated : { ...isolated, RIPPLE_TOKEN: token };
};

const startCall = (args: string[], options: CallOptions) => {
  const child = tracked(
    Bun.spawn([process.execPath, entryPoint, 'call', ...args], {
      stdin: options.stdin === undefined ? 'ignore' : new TextEncoder().encode(options.stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      env: environmentOf(options),
    }),
  );
  const result: Promise<CommandResult> = Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]).then(([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode }));
  return { child, result };
};

const call = (args: string[], options: CallOptions) => startCall(args, options).result;

// Booleans, so that a failure never prints a token.
const expectNoSecret = (result: CommandResult, ...secrets: string[]) => {
  for (const secret of secrets) {
    expect(result.stdout.includes(secret)).toBe(false);
    expect(result.stderr.includes(secret)).toBe(false);
  }
};

// A listener that counts the connections it gets and answers none: the daemon's stand-in where
// nothing may be sent, and a proxy that must never be used.
const startRecorder = async () => {
  const counted = { connections: 0 };
  const server = createServer((socket) => {
    counted.connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { port, counted, stop: () => new Promise((resolve) => server.close(resolve)) };
};

// The operator API answers as the overview fixes it; a test reads only what it needs.
const operatorAnswer = async <Answer>(
  daemon: RunningDaemon,
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<Answer> => (await callOperatorApi(daemon, method, path, body)).body as Answer;

const register = async (daemon: RunningDaemon, name: string): Promise<string> =>
  (await operatorAnswer<{ token: string }>(daemon, 'POST', '/operator/agents', { name })).token;

const rotate = async (daemon: RunningDaemon, name: string): Promise<string> =>
  (await operatorAnswer<{ token: string }>(daemon, 'POST', `/operator/agents/${name}/rotate`))
    .token;

const waitingOf = async (daemon: RunningDaemon, name: string): Promise<boolean | undefined> =>
  (
    await operatorAnswer<{ agents: { name: string; waiting: boolean }[] }>(
      daemon,
      'GET',
      '/operator/agents',
    )
  ).agents.find((agent) => agent.name === name)?.waiting;

const untilWaiting = (daemon: RunningDaemon, name: string, waiting: boolean) =>
  readOnceSettled(
    () => waitingOf(daemon, name),
    (reading) => reading === waiting,
    settleDeadlineMs,
  );

const inboxOf = async (daemon: RunningDaemon, name: string) =>
  (
    await operatorAnswer<{ messages: { id: string; state: string }[] }>(
      daemon,
      'GET',
      `/operator/agents/${name}/inbox`,
    )
  ).messages;

const noNews = { messages: [], abandoned: [], held: [], unread_left: 0 };

describe('ripple call', () => {
  let daemon: RunningDaemon;
  let directory: string;

  const tokenFile = async (name: string, text: string, mode = 0o600) => {
    const path = join(directory, `${name}.token`);
    await writeFile(path, text);
    await chmod(path, mode);
    return path;
  };

  beforeAll(async () => {
    daemon = await startDaemon(undefined, { args: ['--wake', 'in-session'] });
    directory = await mkdtemp(join(tmpdir(), 'ripple-call-'));
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
    await rm(directory, { recursive: true, force: true });
  });

  describe('exits 0', () => {
    it('acts as the agent of a private token file, and names it and the daemon version', async () => {
      const token = await register(daemon, 'call-ada');
      const path = await tokenFile('call-ada', `${token}\n`);

      const result = await call(['agents', '--token-file', path], { port: daemon.port });

      expect({ exitCode: result.exitCode, stderr: result.stderr }).toEqual({
        exitCode: 0,
        stderr: '',
      });
      expect(result.stdout).toEndWith('}\n');
      expect(JSON.parse(result.stdout)).toMatchObject({ you: 'call-ada', version });
      expectNoSecret(result, token);
    });

    it('acts as the agent of the token file, not that of RIPPLE_TOKEN', async () => {
      const [first, second] = [
        await register(daemon, 'call-file-agent'),
        await register(daemon, 'call-env-agent'),
      ];
      const path = await tokenFile('call-file-agent', `${first}\n`);

      const result = await call(['agents', '--token-file', path], {
        port: daemon.port,
        token: second,
      });

      expect(JSON.parse(result.stdout)).toMatchObject({ you: 'call-file-agent' });
      expectNoSecret(result, first, second);
    });

    it('stores a body from stdin byte for byte, its multibyte text and final newline included', async () => {
      const token = await register(daemon, 'call-body-sender');
      await register(daemon, 'call-body-reader');
      const body = 'Grüße, 世界 — 🌊\nsecond line\n';

      const result = await call(
        ['send', '{"to":["call-body-reader"],"kind":"note"}', '--body-stdin'],
        {
          port: daemon.port,
          token,
          stdin: body,
        },
      );

      expect(result.exitCode).toBe(0);
      const [{ id }] = JSON.parse(result.stdout).receipts;
      const stored = await operatorAnswer<{ message: { body: string } }>(
        daemon,
        'GET',
        `/operator/messages/${id}`,
      );
      expect(stored.message.body).toBe(body);
      expectNoSecret(result, token);
    });

    it('answers a second send with the same idempotency key as a replay, storing one message', async () => {
      const token = await register(daemon, 'call-retry-sender');
      await register(daemon, 'call-retry-reader');
      const send = () =>
        call(
          [
            'send',
            '{"to":["call-retry-reader"],"kind":"note","body":"once","idempotency_key":"call-retry-1"}',
          ],
          { port: daemon.port, token },
        );

      const first = await send();
      const second = await send();

      expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
      const [firstReceipt] = JSON.parse(first.stdout).receipts;
      expect(firstReceipt).toMatchObject({ replay: false });
      const [secondReceipt] = JSON.parse(second.stdout).receipts;
      expect(secondReceipt).toMatchObject({ replay: true, id: firstReceipt.id });
      expect(await inboxOf(daemon, 'call-retry-reader')).toHaveLength(1);
    });

    // Both held 12 s at once: past the 10 s of other tools, so neither is cut by that limit.
    it('holds wait for its own timeout, and news with no limit', async () => {
      const waiter = await register(daemon, 'call-long-waiter');
      const reader = await register(daemon, 'call-long-newsreader');
      const sender = await register(daemon, 'call-long-newssender');
      const waiting = startCall(['wait', '{"timeout_seconds":12}'], {
        port: daemon.port,
        token: waiter,
      });
      const reading = startCall(['news'], { port: daemon.port, token: reader });
      await Bun.sleep(12_000);

      await call(['send', '{"to":["call-long-newsreader"],"kind":"note","body":"late"}'], {
        port: daemon.port,
        token: sender,
      });
      const [waited, read] = [await waiting.result, await reading.result];

      expect({ exitCode: waited.exitCode, news: JSON.parse(waited.stdout) }).toEqual({
        exitCode: 0,
        news: noNews,
      });
      expect({ exitCode: read.exitCode, news: JSON.parse(read.stdout) }).toEqual({
        exitCode: 0,
        news: { news: { unread: 1, other: 0 }, replaced: false },
      });
    });
  });

  describe('exits 1', () => {
    it('prints the refusal of a rotated token on stdout', async () => {
      const token = await register(daemon, 'call-rotated');
      await rotate(daemon, 'call-rotated');

      const result = await call(['agents'], { port: daemon.port, token });

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: 'token_invalid' } });
      expect(result.stderr).toMatch(/^Ripple refused agents: token_invalid: .+\n$/);
      expectNoSecret(result, token);
    });

    it('prints a refusal of the tool on stdout', async () => {
      const token = await register(daemon, 'call-bad-read');

      const result = await call(['read', '{"ids":["nope"]}'], { port: daemon.port, token });

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: 'invalid_argument' } });
      expect(result.stderr).toMatch(/^Ripple refused read: invalid_argument: ids .+\n$/);
      expectNoSecret(result, token);
    });

    it('sends a body to a tool that takes none, and the daemon refuses it', async () => {
      const token = await register(daemon, 'call-agents-body');

      const result = await call(['agents', '--body-stdin'], {
        port: daemon.port,
        token,
        stdin: 'hello',
      });

      expect(result.exitCode).toBe(1);
      const { error } = JSON.parse(result.stdout);
      expect(error.code).toBe('invalid_argument');
      expect(error.message).toContain('"body"');
    });

    it.skipIf(process.platform === 'win32').each([0o640, 0o604, 0o660])(
      'refuses a token file open to other users, mode %o, sending nothing',
      async (mode) => {
        const recorder = await startRecorder();
        const token = await register(daemon, `call-open-${mode.toString(8)}`);
        const path = await tokenFile(`open-${mode.toString(8)}`, `${token}\n`, mode);

        const result = await call(['agents', '--token-file', path], { port: recorder.port });
        await recorder.stop();

        expect({ exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr }).toEqual(
          {
            exitCode: 1,
            stdout: '',
            stderr: `The token file ${path} is open to other users (mode ${mode.toString(8)}). Run chmod 600 ${path}, then run the command again.\n`,
          },
        );
        expect(recorder.counted.connections).toBe(0);
        expectNoSecret(result, token);
      },
    );
  });

  describe('exits 2', () => {
    it.each([
      ['no RIPPLE_TOKEN', undefined],
      ['an empty RIPPLE_TOKEN', ''],
    ])('asks for a token with %s, sending nothing', async (_case, token) => {
      const recorder = await startRecorder();

      const result = await call(['agents'], {
        port: recorder.port,
        ...(token === undefined ? {} : { token }),
      });
      await recorder.stop();

      expect(result).toEqual({
        exitCode: 2,
        stdout: '',
        stderr: 'ripple call needs an agent token: set RIPPLE_TOKEN or pass --token-file <path>.\n',
      });
      expect(recorder.counted.connections).toBe(0);
    });

    // A blocking open of a FIFO holds Bun's JS thread itself, so only another process can bound it.
    it('refuses a FIFO without waiting for a writer', async () => {
      const path = join(directory, 'call.fifo');
      expect(Bun.spawnSync(['mkfifo', '-m', '600', path]).exitCode).toBe(0);
      const started = startCall(['agents', '--token-file', path], { port: daemon.port });

      const ended = await Promise.race([
        started.result,
        Bun.sleep(settleDeadlineMs).then(() => undefined),
      ]);
      started.child.kill('SIGKILL');

      expect(ended).toEqual({
        exitCode: 2,
        stdout: '',
        stderr: `The token file ${path} is not a regular file: nothing was sent.\n`,
      });
    });

    it('refuses the operator token file, so it never reaches the listener', async () => {
      const recorder = await startRecorder();
      const path = join(daemon.dataDirectory, 'operator.token');

      const result = await call(['agents', '--token-file', path], { port: recorder.port });
      await recorder.stop();

      expect(result).toEqual({
        exitCode: 2,
        stdout: '',
        stderr: `The token file ${path} does not hold an agent token (rpl_ and 43 more characters): nothing was sent.\n`,
      });
      expect(recorder.counted.connections).toBe(0);
    });

    // Every place of the command line a token could stand: it reaches neither the wire nor an output.
    it.each([
      ['--token=<token>', (token: string) => ['agents', `--token=${token}`]],
      ['--token <token>', (token: string) => ['agents', '--token', token]],
      ['--token-file <token>', (token: string) => ['agents', '--token-file', token]],
      ['--body-file=<token>', (token: string) => ['send', `--body-file=${token}`]],
      ['--<token>', (token: string) => ['agents', `--${token}`]],
      ['a tool holding it', (token: string) => [`agents${token}`]],
      ['a JSON value', (token: string) => ['send', `{"to":"${token}"}`]],
      ['the tool, padded', (token: string) => [`${token} `]],
    ])('refuses a token given as %s, never repeating it', async (_case, place) => {
      const recorder = await startRecorder();
      const token = `rpl_${'k'.repeat(43)}`;

      const result = await call(place(token), { port: recorder.port });
      await recorder.stop();

      expect({ exitCode: result.exitCode, stdout: result.stdout }).toEqual({
        exitCode: 2,
        stdout: '',
      });
      expect(result.stderr).toStartWith('ripple call takes no token as an argument:');
      expect(recorder.counted.connections).toBe(0);
      expectNoSecret(result, token);
    });

    it('refuses a body from stdin that holds a token, sending nothing', async () => {
      const recorder = await startRecorder();
      const token = `rpl_${'j'.repeat(43)}`;

      const result = await call(['send', '{"to":["call-ada"],"kind":"note"}', '--body-stdin'], {
        port: recorder.port,
        stdin: `${token}\n`,
      });
      await recorder.stop();

      expect({ exitCode: result.exitCode, stdout: result.stdout }).toEqual({
        exitCode: 2,
        stdout: '',
      });
      expect(result.stderr).toStartWith('ripple call takes no token as an argument:');
      expect(recorder.counted.connections).toBe(0);
      expectNoSecret(result, token);
    });

    it('refuses RIPPLE_PORT=0 as for every command, before reading the token', async () => {
      const result = await call(['agents'], { port: 0, token: 'not-a-token' });

      expect(result).toEqual({
        exitCode: 2,
        stdout: '',
        stderr: '"0" is not a port: use a number from 1 to 65535\n',
      });
    });

    it('refuses arguments that are not JSON, with the usage', async () => {
      const recorder = await startRecorder();

      const result = await call(['send', '{to:'], { port: recorder.port });
      await recorder.stop();

      expect({ exitCode: result.exitCode, stdout: result.stdout }).toEqual({
        exitCode: 2,
        stdout: '',
      });
      expect(recorder.counted.connections).toBe(0);
      expect(result.stderr).toMatch(
        /^The arguments of ripple call are not JSON\.\nusage: ripple call <tool> /,
      );
    });
  });

  describe('exits 3', () => {
    it('cannot reach a port where nothing listens', async () => {
      const recorder = await startRecorder();
      await recorder.stop();
      const token = await register(daemon, 'call-unreachable');

      const result = await call(['agents'], { port: recorder.port, token });

      expect(result).toEqual({
        exitCode: 3,
        stdout: '',
        stderr: `Cannot reach the Ripple daemon at http://127.0.0.1:${recorder.port}. Start it with ripple serve.\n`,
      });
    });
  });

  describe('what the command line hands the request', () => {
    it('writes an answer whose strings hold DEL, C1 and raw CR as one line of the same JSON', async () => {
      const character = (code: number) => String.fromCharCode(code);
      const text = `{"body":"a${character(0x9b)}b${character(0x7f)}"${character(13)},"n":1}`;
      const listener = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () =>
          Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } }),
      });

      const result = await call(['agents'], {
        port: listener.port ?? 0,
        token: `rpl_${'e'.repeat(43)}`,
      });
      await listener.stop(true);

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(JSON.parse(text));
      expect(result.stdout).toBe('{"body":"a\\u009bb\\u007f","n":1}\n');
    });

    it('sends the hint variables of the session and the version of this binary', async () => {
      const received: { headers: Record<string, string>; body: string }[] = [];
      const listener = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: async (request) => {
          received.push({
            headers: Object.fromEntries(request.headers),
            body: await request.text(),
          });
          return Response.json({
            jsonrpc: '2.0',
            id: 1,
            result: { content: [{ type: 'text', text: '{"you":"call-hinted"}' }] },
          });
        },
      });
      const token = `rpl_${'h'.repeat(43)}`;

      const result = await call(['agents'], {
        port: listener.port ?? 0,
        token,
        environment: {
          HERDR_PANE_ID: 'pane-3',
          HERDR_SOCKET_PATH: '/run/herdr-3.sock',
          CLAUDE_CODE_MESSAGING_SOCKET: '/run/claude-3.sock',
        },
      });
      await listener.stop(true);

      expect(result).toEqual({ exitCode: 0, stdout: '{"you":"call-hinted"}\n', stderr: '' });
      expect(received).toHaveLength(1);
      const [request] = received;
      expect({
        pane: request?.headers['ripple-herdr-pane'],
        socket: request?.headers['ripple-herdr-socket'],
        claude: request?.headers['ripple-claude-code-socket'],
        client: JSON.parse(request?.body ?? '{}').params._meta[
          'io.modelcontextprotocol/clientInfo'
        ],
      }).toEqual({
        pane: 'pane-3',
        socket: '/run/herdr-3.sock',
        claude: '/run/claude-3.sock',
        client: { name: 'ripple', version },
      });
    });
  });

  describe('where the secret could leak', () => {
    it('ignores every proxy variable Bun would honour for 127.0.0.1', async () => {
      const proxy = await startRecorder();
      const token = await register(daemon, 'call-proxied');
      const at = `http://127.0.0.1:${proxy.port}`;

      const result = await call(['agents'], {
        port: daemon.port,
        token,
        environment: {
          HTTP_PROXY: at,
          http_proxy: at,
          ALL_PROXY: at,
          all_proxy: at,
          NO_PROXY: '',
          no_proxy: '',
        },
      });
      await proxy.stop();

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ you: 'call-proxied' });
      expect(proxy.counted.connections).toBe(0);
    });

    it('prints no request where Bun is asked to log every fetch', async () => {
      const token = await register(daemon, 'call-verbose');

      const result = await call(['agents'], {
        port: daemon.port,
        token,
        environment: { BUN_CONFIG_VERBOSE_FETCH: 'curl' },
      });

      expect(result.exitCode).toBe(0);
      expectNoSecret(result, token);
      expect(result.stderr).toBe('');
    });
  });

  describe('interrupted while the daemon holds the call', () => {
    it.each(['SIGTERM', 'SIGINT'] as const)(
      'ends the held wait on %s, so a later message stays unread',
      async (signal) => {
        const name = `call-held-${signal.toLowerCase()}`;
        const token = await register(daemon, name);
        const sender = await register(daemon, `${name}-sender`);
        const held = startCall(['wait', '{"timeout_seconds":30}'], { port: daemon.port, token });
        expect(await untilWaiting(daemon, name, true)).toBe(true);

        held.child.kill(signal);
        const ended = await held.result;
        const waitingAfter = await untilWaiting(daemon, name, false);
        await call(['send', `{"to":["${name}"],"kind":"note","body":"after"}`], {
          port: daemon.port,
          token: sender,
        });

        expect({ signal: held.child.signalCode, stdout: ended.stdout }).toEqual({
          signal,
          stdout: '',
        });
        expect(waitingAfter).toBe(false);
        expect((await inboxOf(daemon, name)).map((message) => message.state)).toEqual(['unread']);
      },
    );

    it('ends a held news on SIGTERM, so the next news answers at once with the message after it', async () => {
      const token = await register(daemon, 'call-news-held');
      const sender = await register(daemon, 'call-news-sender');
      // Two requests: the older one ends replaced (ADR 0044), which proves the newer one is held.
      const first = startCall(['news'], { port: daemon.port, token });
      const second = startCall(['news'], { port: daemon.port, token });
      const replaced = await Promise.race([
        first.result.then((result) => ({ result, other: second })),
        second.result.then((result) => ({ result, other: first })),
      ]);
      expect(JSON.parse(replaced.result.stdout)).toEqual({ news: null, replaced: true });

      replaced.other.child.kill('SIGTERM');
      const killed = await replaced.other.result;
      await call(['send', '{"to":["call-news-held"],"kind":"note","body":"after"}'], {
        port: daemon.port,
        token: sender,
      });
      const next = await call(['news'], { port: daemon.port, token });

      expect({ signal: replaced.other.child.signalCode, stdout: killed.stdout }).toEqual({
        signal: 'SIGTERM',
        stdout: '',
      });
      expect({ exitCode: next.exitCode, news: JSON.parse(next.stdout) }).toEqual({
        exitCode: 0,
        news: { news: { unread: 1, other: 0 }, replaced: false },
      });
    });

    it('prints the refusal when the token is rotated during a held wait', async () => {
      const token = await register(daemon, 'call-rotated-held');
      const held = startCall(['wait', '{"timeout_seconds":30}'], { port: daemon.port, token });
      expect(await untilWaiting(daemon, 'call-rotated-held', true)).toBe(true);

      await rotate(daemon, 'call-rotated-held');
      const result = await held.result;

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: 'token_invalid' } });
      expectNoSecret(result, token);
    });

    it('prints no news when the daemon stops gracefully during a held wait', async () => {
      const own = await startDaemon();
      const token = await register(own, 'call-stopped');
      const held = startCall(['wait', '{"timeout_seconds":30}'], { port: own.port, token });
      expect(await untilWaiting(own, 'call-stopped', true)).toBe(true);

      const result = await own
        .stop()
        .then(() => held.result)
        .finally(() => removeDataDirectory(own.dataDirectory));

      expect({ exitCode: result.exitCode, news: JSON.parse(result.stdout) }).toEqual({
        exitCode: 0,
        news: noNews,
      });
    });

    it('cannot reach a daemon killed during a held wait', async () => {
      const own = await startDaemon();
      const token = await register(own, 'call-killed');
      const held = startCall(['wait', '{"timeout_seconds":30}'], { port: own.port, token });
      expect(await untilWaiting(own, 'call-killed', true)).toBe(true);

      own.kill();
      const result = await held.result.finally(() => removeDataDirectory(own.dataDirectory));

      expect({ exitCode: result.exitCode, stdout: result.stdout }).toEqual({
        exitCode: 3,
        stdout: '',
      });
      expect(result.stderr).toStartWith('Cannot reach the Ripple daemon at');
    });
  });
});
