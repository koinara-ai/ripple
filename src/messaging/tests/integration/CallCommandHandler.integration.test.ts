import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createServer, type Server, type Socket } from 'node:net';
import {
  type CallArguments,
  CallCommandHandler,
} from '@/messaging/infrastructure/cli/CallCommandHandler';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { serveStandInDaemon } from '@/shared/tests/integration/standInDaemon';

// The daemon's answer is read from a socket another process writes: one table over what it can
// send, against a stand-in listener that records every request.

type Recorded = { url: string; method: string; headers: Record<string, string>; body: string };
type Outcome = { exitCode: number; stdout: string; stderr: string };

const token = `rpl_${'t'.repeat(40)}Ok9`;
const hints = {
  HERDR_PANE_ID: 'pane-7',
  HERDR_SOCKET_PATH: '/run/herdr.sock',
  CLAUDE_CODE_MESSAGING_SOCKET: '/run/claude.sock',
};
const limitSeconds = 0.2;

const rpc = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
const textResult = (text: string, extra: Record<string, unknown> = {}) =>
  rpc({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], ...extra } });
const refusalText = JSON.stringify({
  error: { code: 'invalid_argument', message: 'ids holds an id that is not a message id.' },
});
const tokenRefusal = (code: string) =>
  rpc(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32001, message: `Refused: ${code}.`, data: { code } },
    },
    { status: 401 },
  );

// A body that never ends: a new chunk each time the client asks.
const endless = () =>
  new ReadableStream({
    pull: (controller) => controller.enqueue(new Uint8Array(64 * 1024).fill(32)),
  });
// The headers, then one byte and nothing more.
const stalled = () =>
  new ReadableStream({
    start: (controller) => controller.enqueue(new TextEncoder().encode('{')),
    pull: () => new Promise(() => undefined),
  });

const outcomeOf = async (call: Promise<{ stdout: string; stderr: string }>): Promise<Outcome> => {
  try {
    return { exitCode: 0, ...(await call) };
  } catch (error) {
    if (!(error instanceof CommandFailure)) {
      throw error;
    }
    return { exitCode: error.exitCode, stdout: error.stdout, stderr: error.message };
  }
};

const occurrences = (text: string, part: string) => text.split(part).length - 1;

const expectNoToken = (outcome: Outcome) =>
  expect(`${outcome.stdout}${outcome.stderr}`.includes(token)).toBe(false);

describe('ripple call, against what a daemon can answer', () => {
  let answer: (request: Request) => Response | Promise<Response>;
  let recorded: Recorded[];
  const server = serveStandInDaemon(async (request) => {
    recorded.push({
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    });
    return answer(request);
  });
  const port = server.port ?? 0;
  const notRippleBody = (status: number) =>
    `The Ripple daemon at http://127.0.0.1:${port} answered HTTP ${status} without a Ripple body.`;

  const call = (
    tool = 'agents',
    args: CallArguments = {},
    environment: Record<string, string> = hints,
    to = port,
    limit = Maybe.some(limitSeconds),
  ) =>
    outcomeOf(
      new CallCommandHandler({
        port: to,
        version: '1.2.3',
        environment: { RIPPLE_TOKEN: token, ...environment },
        platform: 'linux',
        timeLimit: () => limit,
      }).call(tool, args, Maybe.none()),
    );

  // What every answer must leave: one request, the token once and only as the bearer, no Origin,
  // the hint headers, and no token in the output.
  const hintValues = {
    pane: hints.HERDR_PANE_ID,
    socket: hints.HERDR_SOCKET_PATH,
    claude: hints.CLAUDE_CODE_MESSAGING_SOCKET,
  };

  const expectOneCleanRequest = (outcome: Outcome, expectedHints = hintValues) => {
    expect(recorded).toHaveLength(1);
    const [request] = recorded;
    const everything = JSON.stringify(request);
    expect(occurrences(everything, token)).toBe(1);
    expect(request?.headers.authorization).toBe(`Bearer ${token}`);
    expect(request?.headers.origin).toBeUndefined();
    expect({
      pane: request?.headers['ripple-herdr-pane'],
      socket: request?.headers['ripple-herdr-socket'],
      claude: request?.headers['ripple-claude-code-socket'],
    }).toEqual(expectedHints);
    expectNoToken(outcome);
  };

  beforeEach(() => {
    recorded = [];
    answer = () => textResult('{}');
  });

  it('sends one 2026-07-28 tools/call as the agent, with no session', async () => {
    const outcome = await call('read', { ids: ['msg_1'] });

    expectOneCleanRequest(outcome);
    const [request] = recorded;
    expect({
      url: request?.url,
      method: request?.method,
      contentType: request?.headers['content-type'],
      accept: request?.headers.accept,
      method_: request?.headers['mcp-method'],
      name: request?.headers['mcp-name'],
      protocol: request?.headers['mcp-protocol-version'],
      session: request?.headers['mcp-session-id'],
      body: JSON.parse(request?.body ?? ''),
    }).toEqual({
      url: `http://127.0.0.1:${port}/mcp`,
      method: 'POST',
      contentType: 'application/json',
      accept: 'application/json, text/event-stream',
      method_: 'tools/call',
      name: 'read',
      protocol: '2026-07-28',
      session: undefined,
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'read',
          arguments: { ids: ['msg_1'] },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name: 'ripple', version: '1.2.3' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      },
    });
  });

  it.each([
    ['a tool name with a line break', 'bad\nname', hints, 'the tool name'],
    ['a tool name outside Latin-1', '送信', hints, 'the tool name'],
    [
      'a hint variable outside Latin-1',
      'agents',
      { ...hints, HERDR_SOCKET_PATH: '/run/送信.sock' },
      'HERDR_SOCKET_PATH',
    ],
    ['a pane outside Latin-1', 'agents', { ...hints, HERDR_PANE_ID: '窓' }, 'HERDR_PANE_ID'],
    ['a tool name with an escape character', 'agents\u001b[2J', hints, 'the tool name'],
    [
      'a pane with an escape character',
      'agents',
      { ...hints, HERDR_PANE_ID: 'pane\u001b' },
      'HERDR_PANE_ID',
    ],
    [
      'a pane with a delete character',
      'agents',
      { ...hints, HERDR_PANE_ID: 'pane\u007f' },
      'HERDR_PANE_ID',
    ],
    ['a tool name with a unit separator', 'agents\u001f', hints, 'the tool name'],
    ['a tool name with a C1 control', 'agents\u0085', hints, 'the tool name'],
    [
      'a Claude Code socket with a line break',
      'agents',
      { ...hints, CLAUDE_CODE_MESSAGING_SOCKET: '/run/a\nb.sock' },
      'CLAUDE_CODE_MESSAGING_SOCKET',
    ],
  ])(
    'sends nothing for %s, which no HTTP header can carry',
    async (_case, tool, environment, source) => {
      const outcome = await call(tool, {}, environment);

      expect(outcome).toEqual({
        exitCode: 1,
        stdout: '',
        stderr: `ripple call cannot send ${source} in an HTTP header: nothing was sent.`,
      });
      expect(recorded).toEqual([]);
    },
  );

  it('sends empty hint headers when the variables are unset', async () => {
    const outcome = await call('agents', {}, {});

    expectOneCleanRequest(outcome, { pane: '', socket: '', claude: '' });
  });

  it('prints the text of a result as the daemon sent it, ignoring fields it does not know', async () => {
    const text = '{"you":"ada","version":"9.9.9"}';
    answer = () =>
      textResult(text, { structuredContent: { you: 'ada' }, resultType: 'complete', _meta: {} });

    const outcome = await call();

    expect(outcome).toEqual({ exitCode: 0, stdout: `${text}\n`, stderr: '' });
    expectOneCleanRequest(outcome);
  });

  it('prints the same JSON value with no raw control or bidi character but its final line feed', async () => {
    const character = (code: number) => String.fromCharCode(code);
    const raw = `{"body":"a${character(0x9b)}b${character(0x7f)}c${character(0x202e)}d"${character(13)},${character(9)}"n":1}`;
    answer = () => textResult(raw);

    const outcome = await call();

    expect(JSON.parse(outcome.stdout)).toEqual(JSON.parse(raw));
    expect(outcome.stdout).toBe('{"body":"a\\u009bb\\u007fc\\u202ed","n":1}\n');
    expect(outcome.stdout.slice(0, -1)).not.toMatch(/[\p{Cc}\u202e]/u);
  });

  it('prints a refusal whose message holds a bidi character with it escaped', async () => {
    const text = JSON.stringify({
      error: { code: 'invalid_argument', message: `ids ${String.fromCharCode(0x202e)}x.` },
    });
    answer = () => textResult(text, { isError: true });

    const outcome = await call('read');

    expect(outcome.stderr).toBe('Ripple refused read: invalid_argument: ids \\u202ex.');
  });

  it('prints a refusal of the tool with its code and message', async () => {
    answer = () => textResult(refusalText, { isError: true });

    const outcome = await call('read');

    expect(outcome).toEqual({
      exitCode: 1,
      stdout: `${refusalText}\n`,
      stderr: 'Ripple refused read: invalid_argument: ids holds an id that is not a message id.',
    });
    expectOneCleanRequest(outcome);
  });

  it.each([
    ['a refusal whose text is not JSON', () => textResult('nope', { isError: true })],
    ['a refusal with no code', () => textResult('{"error":{"message":"x"}}', { isError: true })],
    ['no content block', () => rpc({ jsonrpc: '2.0', id: 1, result: { content: [] } })],
    [
      'two content blocks',
      () =>
        rpc({
          jsonrpc: '2.0',
          id: 1,
          result: {
            content: [
              { type: 'text', text: '{}' },
              { type: 'text', text: '{}' },
            ],
          },
        }),
    ],
    [
      'a block that is not text',
      () => rpc({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'resource', text: '{}' }] } }),
    ],
    ['text that is not a JSON object', () => textResult('[1]')],
    ['text that is a JSON string', () => textResult('"x"')],
    [
      'a text that is a list holding JSON',
      () => rpc({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: ['{}'] }] } }),
    ],
    ['a refusal whose error is null', () => textResult('{"error":null}', { isError: true })],
    ['an error that is null', () => rpc({ jsonrpc: '2.0', id: 1, error: null })],
    ['text that is not JSON', () => textResult('hello')],
    [
      'a JSON-RPC message of another version',
      () => rpc({ jsonrpc: '1.0', id: 1, result: { content: [{ type: 'text', text: '{}' }] } }),
    ],
    ['JSON that is not JSON-RPC', () => rpc({ you: 'ada' })],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 })],
    [
      'a result whose text is not UTF-8',
      () => {
        const [before, after] = JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: { content: [{ type: 'text', text: '{"a":"-"}' }] },
        }).split('-');
        return new Response(
          Buffer.concat([Buffer.from(before ?? ''), Buffer.from([0xff]), Buffer.from(after ?? '')]),
        );
      },
    ],
    [
      'an event stream',
      () =>
        new Response(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{}' }] } })}\n\n`,
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    ],
    ['an error with no message', () => rpc({ jsonrpc: '2.0', id: 1, error: { code: -32602 } })],
  ])('fails on %s, printing nothing on stdout', async (_case, reply) => {
    answer = reply;

    const outcome = await call();

    expect(outcome).toEqual({ exitCode: 1, stdout: '', stderr: notRippleBody(200) });
    expectOneCleanRequest(outcome);
  });

  // A whole result of the given size in bytes, its text padded.
  const resultOfSize = (bytes: number) => {
    const shape = (pad: string) =>
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { content: [{ type: 'text', text: JSON.stringify({ pad }) }] },
      });
    const body = shape('a'.repeat(bytes - shape('').length));
    expect(Buffer.byteLength(body)).toBe(bytes);
    return body;
  };

  it('reads an answer of exactly 1 MiB', async () => {
    const body = resultOfSize(1024 * 1024);
    answer = () => new Response(body);

    const outcome = await call();

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toHaveLength(JSON.parse(body).result.content[0].text.length + 1);
    expectOneCleanRequest(outcome);
  });

  it('fails on an answer of 1 MiB and one byte', async () => {
    const body = resultOfSize(1024 * 1024 + 1);
    answer = () => new Response(body);

    const outcome = await call();

    expect(outcome).toEqual({ exitCode: 1, stdout: '', stderr: notRippleBody(200) });
    expectOneCleanRequest(outcome);
  });

  it('fails on a body over 1 MiB that never ends, and stops reading it', async () => {
    answer = () => new Response(endless(), { headers: { 'content-type': 'application/json' } });

    const outcome = await call();

    expect(outcome).toEqual({ exitCode: 1, stdout: '', stderr: notRippleBody(200) });
    expectOneCleanRequest(outcome);
  });

  it('names a JSON-RPC error of the daemon, as for an unknown tool', async () => {
    answer = () =>
      rpc({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Tool nope not found' } });

    const outcome = await call('nope');

    expect(outcome).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: 'Ripple refused nope: Tool nope not found',
    });
    expectOneCleanRequest(outcome);
  });

  // The daemon words its own failure as a refusal with Ripple's code (requestRefusals.ts).
  it('prints the coded error of the daemon on a 500 as a refusal', async () => {
    const message = 'Ripple failed on its side.';
    answer = () =>
      rpc(
        {
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32603, message, data: { code: 'internal_error' } },
        },
        { status: 500 },
      );

    const outcome = await call();

    expect(outcome).toEqual({
      exitCode: 1,
      stdout: `${JSON.stringify({ error: { code: 'internal_error', message } })}\n`,
      stderr: `Ripple refused agents: internal_error: ${message}`,
    });
    expectOneCleanRequest(outcome);
  });

  // Text from whoever answers on the port must not drive the terminal or forge a second line.
  it.each([
    [
      'a coded error',
      () =>
        rpc(
          {
            jsonrpc: '2.0',
            id: 1,
            error: {
              code: -32603,
              message: 'boom \u001b]0;pwned\u0007\u001b[2J\nThe Ripple daemon is fine',
              data: { code: 'internal\u009b_error' },
            },
          },
          { status: 500 },
        ),
      'Ripple refused agents: internal\\u009b_error: boom \\u001b]0;pwned\\u0007\\u001b[2J\\u000aThe Ripple daemon is fine',
    ],
    [
      'a tool refusal',
      () =>
        textResult(
          JSON.stringify({ error: { code: 'invalid_argument', message: '\u001b[31mred\r' } }),
          {
            isError: true,
          },
        ),
      'Ripple refused agents: invalid_argument: \\u001b[31mred\\u000d',
    ],
    [
      'an unknown tool',
      () =>
        rpc({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32602, message: 'Tool \u001b[2J not found' },
        }),
      'Ripple refused agents: Tool \\u001b[2J not found',
    ],
    [
      'the edges of the escaped ranges',
      () =>
        rpc({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32602, message: '\u001f \u009f é   ~' },
        }),
      'Ripple refused agents: \\u001f \\u009f é   ~',
    ],
  ])('writes control characters of %s escaped, on one line', async (_case, reply, line) => {
    answer = reply;

    const outcome = await call();

    expect(outcome.stderr).toBe(line);
    const controls = Array.from(outcome.stderr).filter((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    });
    expect(controls).toEqual([]);
  });

  it.each(['token_invalid', 'token_missing'])(
    'prints a refusal of the token, %s, as a tool refusal',
    async (code) => {
      answer = () => tokenRefusal(code);

      const outcome = await call();

      expect(outcome).toEqual({
        exitCode: 1,
        stdout: `${JSON.stringify({ error: { code, message: `Refused: ${code}.` } })}\n`,
        stderr: `Ripple refused agents: ${code}: Refused: ${code}.`,
      });
      expectOneCleanRequest(outcome);
    },
  );

  it.each([
    ['a 401 with no Ripple body', 401, () => new Response('Unauthorized', { status: 401 })],
    [
      'a 401 whose error has no code',
      401,
      () =>
        rpc({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'no' } }, { status: 401 }),
    ],
    [
      'a 401 whose error has a code and no message',
      401,
      () =>
        rpc(
          { jsonrpc: '2.0', id: null, error: { code: -32001, data: { code: 'token_invalid' } } },
          { status: 401 },
        ),
    ],
    ['a 204 with no body', 204, () => new Response(null, { status: 204 })],
    ['a 403', 403, () => new Response('Forbidden', { status: 403 })],
    ['a 404', 404, () => new Response('Not Found', { status: 404 })],
    [
      'a 500',
      500,
      () =>
        rpc(
          { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{}' }] } },
          { status: 500 },
        ),
    ],
  ])('fails on %s', async (_case, status, reply) => {
    answer = reply;

    const outcome = await call();

    expect(outcome).toEqual({ exitCode: 1, stdout: '', stderr: notRippleBody(status) });
    expectOneCleanRequest(outcome);
  });

  describe('redirected', () => {
    let elsewhere: Recorded[];
    const other = serveStandInDaemon(async (request) => {
      elsewhere.push({
        url: request.url,
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: await request.text(),
      });
      return textResult('{}');
    });

    beforeEach(() => {
      elsewhere = [];
    });

    it('never follows a redirect, so the token goes nowhere else', async () => {
      answer = () =>
        new Response(null, {
          status: 302,
          headers: { location: `http://127.0.0.1:${other.port}/mcp` },
        });

      const outcome = await call();

      expect(outcome).toEqual({ exitCode: 1, stdout: '', stderr: notRippleBody(302) });
      expect(elsewhere).toEqual([]);
      expectOneCleanRequest(outcome);
    });
  });

  it('gives up on a body that stalls after the headers', async () => {
    answer = () => new Response(stalled(), { headers: { 'content-type': 'application/json' } });

    const outcome = await call();

    expect(outcome).toEqual({
      exitCode: 3,
      stdout: '',
      stderr: `The Ripple daemon at http://127.0.0.1:${port} did not answer within ${limitSeconds} s. Restart ripple serve.`,
    });
    expectOneCleanRequest(outcome);
  });

  describe('on a raw socket', () => {
    let socketServer: Server;
    let received: string[];
    let onRequest: (socket: Socket) => void;
    let sockets: Socket[];

    beforeEach(async () => {
      received = [];
      sockets = [];
      socketServer = createServer({ allowHalfOpen: true }, (socket) => {
        sockets.push(socket);
        let text = '';
        received.push('');
        const index = received.length - 1;
        socket.on('data', (chunk) => {
          text += chunk.toString('utf8');
          received[index] = text;
          if (text.includes('\r\n\r\n') && text.includes('"jsonrpc"')) {
            onRequest(socket);
          }
        });
        socket.on('error', () => undefined);
      });
      await new Promise<void>((resolve) => socketServer.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise((resolve) => socketServer.close(resolve));
    });

    const rawPort = () => {
      const address = socketServer.address();
      return typeof address === 'object' && address !== null ? address.port : 0;
    };

    // The checks of expectOneCleanRequest, read from the raw request text.
    const expectOneConnectionWithTheTokenOnce = (outcome: Outcome) => {
      expect(received).toHaveLength(1);
      const raw = received[0] ?? '';
      const header = (name: string) =>
        raw
          .split('\r\n')
          .find((line) => line.toLowerCase().startsWith(`${name}:`))
          ?.slice(name.length + 1)
          .trim();
      expect(occurrences(raw, token)).toBe(1);
      expect({
        authorization: header('authorization'),
        origin: header('origin'),
        pane: header('ripple-herdr-pane'),
        socket: header('ripple-herdr-socket'),
        claude: header('ripple-claude-code-socket'),
      }).toEqual({ authorization: `Bearer ${token}`, origin: undefined, ...hintValues });
      expectNoToken(outcome);
    };

    it('gives up on a daemon that accepts and never answers', async () => {
      onRequest = () => undefined;

      const outcome = await call('agents', {}, hints, rawPort());

      expect(outcome).toEqual({
        exitCode: 3,
        stdout: '',
        stderr: `The Ripple daemon at http://127.0.0.1:${rawPort()} did not answer within ${limitSeconds} s. Restart ripple serve.`,
      });
      expectOneConnectionWithTheTokenOnce(outcome);
    });

    it('cannot reach a daemon whose connection drops in the middle of the body', async () => {
      onRequest = (socket) => {
        socket.write(
          'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 1000\r\n\r\n{"jsonrpc"',
          () => socket.resetAndDestroy(),
        );
      };

      const outcome = await call('agents', {}, hints, rawPort());

      expect(outcome).toEqual({
        exitCode: 3,
        stdout: '',
        stderr: `Cannot reach the Ripple daemon at http://127.0.0.1:${rawPort()}. Start it with ripple serve.`,
      });
      expectOneConnectionWithTheTokenOnce(outcome);
    });
  });

  it('cannot reach a port where nothing listens, for news with no time limit too', async () => {
    const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const free = closed.port ?? 0;
    await closed.stop(true);

    const outcome = await call('news', {}, hints, free, Maybe.none());

    expect(outcome).toEqual({
      exitCode: 3,
      stdout: '',
      stderr: `Cannot reach the Ripple daemon at http://127.0.0.1:${free}. Start it with ripple serve.`,
    });
    expect(recorded).toEqual([]);
  });

  it('cannot reach a port where nothing listens', async () => {
    const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const free = closed.port ?? 0;
    await closed.stop(true);

    const outcome = await call('agents', {}, hints, free);

    expect(outcome).toEqual({
      exitCode: 3,
      stdout: '',
      stderr: `Cannot reach the Ripple daemon at http://127.0.0.1:${free}. Start it with ripple serve.`,
    });
    expect(recorded).toEqual([]);
  });
});
