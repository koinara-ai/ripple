import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { chmod, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import { tracked } from '@/shared/tests/spawnedChildren';
import { version } from '../../../../package.json' with { type: 'json' };
import {
  callOperatorApi,
  connectAgent,
  createDataDirectory,
  e2eTimeoutMs,
  entryPoint,
  logOnceItShows,
  operatorEnvironment,
  type RunningDaemon,
  readOnceSettled,
  removeDataDirectory,
  runRipple,
  settleDeadlineMs,
  startDaemon,
} from './daemonProcess';

setDefaultTimeout(e2eTimeoutMs);

const operatorTokenPath = (directory: string) => join(directory, 'operator.token');

const readOperatorTokenFile = async (directory: string) =>
  OperatorToken.parseFile(await readFile(operatorTokenPath(directory), 'utf8'));

const operatorUrl = (daemon: RunningDaemon, path: string) => daemon.mcpUrl.replace('/mcp', path);

describe('The daemon', () => {
  let daemon: RunningDaemon;
  let agentToken: string;
  let operatorToken: string;

  beforeAll(async () => {
    daemon = await startDaemon();
    agentToken = (
      await runRipple(['agent', 'add', 'builder-1'], operatorEnvironment(daemon))
    ).stdout.trim();
    operatorToken = (await readOperatorTokenFile(daemon.dataDirectory)).token;
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('announces its hooks, then its version, MCP URL and data directory on stderr once it is ready', () => {
    const log = daemon.log();

    expect(log).toStartWith(
      `No send hooks.\nDeliver hooks: loop-guard.\nripple ${version} serving ${daemon.mcpUrl} with data in ${daemon.dataDirectory}\n`,
    );
  });

  it('keeps the operator token and the store in files only its user can read', async () => {
    const files = ['operator.token', 'ripple.db', 'ripple.db-wal'].map((name) =>
      join(daemon.dataDirectory, name),
    );

    const modes = await Promise.all(files.map(async (path) => (await stat(path)).mode & 0o777));

    expect(modes).toEqual([0o600, 0o600, 0o600]);
    expect(operatorToken).toMatch(/^rpo_[A-Za-z0-9_-]{43}$/);
  });

  it('records beside its operator token the port it listens on, not the port 0 it was asked for', async () => {
    const recorded = await readOperatorTokenFile(daemon.dataDirectory);

    expect(recorded).toEqual({ token: operatorToken, port: Maybe.some(daemon.port) });
    expect(daemon.port).toBeGreaterThan(0);
  });

  it('refuses a host that is not loopback and any request with an origin, and logs each refusal', async () => {
    const [foreignHost, withOrigin] = await Promise.all([
      fetchDirectly(daemon.mcpUrl, { method: 'POST', headers: { host: 'evil.example.com' } }),
      fetchDirectly(daemon.mcpUrl, {
        method: 'POST',
        headers: { origin: 'http://127.0.0.1:3000' },
      }),
    ]);

    expect([foreignHost.status, withOrigin.status]).toEqual([403, 403]);
    expect(await logOnceItShows(daemon, 'ripple: refused 403 /mcp untrusted_caller')).toContain(
      'ripple: refused 403 /mcp untrusted_caller',
    );
  });

  // A request the endpoint cannot read: its text never reaches the log, only a fixed line.
  const mcpHeaders = (extra: Record<string, string> = {}) => ({
    authorization: `Bearer ${agentToken}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2026-07-28',
    ...extra,
  });
  const endpointLine = 'ripple: the MCP endpoint could not serve a request';
  // The log written since `from`, once it shows the line, or after settleDeadlineMs.
  const logSince = (from: number, line: string) =>
    readOnceSettled(
      async () => daemon.log().slice(from),
      (log) => log.includes(line),
      settleDeadlineMs,
    );

  it('logs no word of a body that is not JSON, in either era', async () => {
    const word = ['rpl', 'Q'.repeat(43)].join('_');
    const logBefore = daemon.log().length;
    const { 'mcp-protocol-version': _modern, ...legacyHeaders } = mcpHeaders();

    for (const headers of [mcpHeaders(), legacyHeaders]) {
      await fetchDirectly(daemon.mcpUrl, {
        method: 'POST',
        headers,
        body: `{"jsonrpc": "2.0", ${word} }`,
      });
    }
    // A request that is always logged, after both: a barrier for what they logged.
    await fetchDirectly(daemon.mcpUrl, { method: 'POST', headers: { host: 'other.example.com' } });

    const log = await logSince(logBefore, 'ripple: refused 403 /mcp untrusted_caller');
    expect(log).toContain('ripple: refused 403 /mcp untrusted_caller');
    expect(log).not.toContain(word);
  });

  it('logs a fixed line for a request the endpoint refuses, with no raw control character of a tool name or a protocol version', async () => {
    // JSON escapes, which decode to a raw ESC and BEL.
    const control = ['\\u001b]52;c;eA==', '\\u0007'].join('');
    const logBefore = daemon.log().length;

    await fetchDirectly(daemon.mcpUrl, {
      method: 'POST',
      headers: mcpHeaders({ 'mcp-method': 'tools/call', 'mcp-name': 'agents' }),
      body: `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"${control}","arguments":{}}}`,
    });
    await fetchDirectly(daemon.mcpUrl, {
      method: 'POST',
      headers: mcpHeaders({ 'mcp-protocol-version': `1999-01-01${'x'.repeat(3000)}` }),
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    });
    await fetchDirectly(daemon.mcpUrl, { method: 'POST', headers: { host: 'other.example.com' } });

    const log = await logSince(logBefore, 'ripple: refused 403 /mcp untrusted_caller');
    expect(log).toContain(`${endpointLine}.\n`);
    expect(log.replaceAll('\n', '')).not.toMatch(/\p{Cc}/u);
    expect(log).not.toContain('1999-01-01');
  });

  it('logs the fixed line for a 2025-era request whose body is not JSON by its content type', async () => {
    const logBefore = daemon.log().length;
    const { 'mcp-protocol-version': _modern, ...legacyHeaders } = mcpHeaders({
      'content-type': 'text/plain',
    });

    const response = await fetchDirectly(daemon.mcpUrl, {
      method: 'POST',
      headers: legacyHeaders,
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    });

    expect(response.status).toBe(415);
    expect(await logSince(logBefore, endpointLine)).toContain(`${endpointLine}.\n`);
  });

  it('answers 404 with no body on any path other than /mcp and /operator/', async () => {
    const response = await fetch(operatorUrl(daemon, '/.well-known/oauth-protected-resource'));

    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('refuses /mcp without a token, with a wrong one and with the operator token, never logging a token', async () => {
    const calls = [undefined, `rpl_${'A'.repeat(43)}`, operatorToken].map((token) =>
      fetchDirectly(daemon.mcpUrl, {
        method: 'POST',
        headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
        body: '{}',
      }),
    );

    const responses = await Promise.all(calls);

    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(responses.map((response) => response.status)).toEqual([401, 401, 401]);
    expect(bodies).toMatchObject([
      { error: { data: { code: 'token_missing' } } },
      { error: { data: { code: 'token_invalid' } } },
      { error: { data: { code: 'token_invalid' } } },
    ]);
    expect(daemon.log()).not.toContain(operatorToken);
  });

  it('refuses /operator/ with an agent token, before any version is stamped', async () => {
    const response = await fetchDirectly(operatorUrl(daemon, '/operator/agents'), {
      headers: { authorization: `Bearer ${agentToken}`, 'ripple-version': version },
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('ripple-version')).toBeNull();
    expect(await response.json()).toEqual({
      error: { code: 'token_invalid', message: 'Ripple refused this operator token.' },
    });
  });

  it('refuses an operator request from another version, stamps its own and changes nothing', async () => {
    const response = await fetchDirectly(operatorUrl(daemon, '/operator/agents'), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${operatorToken}`,
        'ripple-version': '9.9.9',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'intruder' }),
    });

    expect(response.status).toBe(409);
    expect(response.headers.get('ripple-version')).toBe(version);
    expect(await response.json()).toMatchObject({
      error: { code: 'version_mismatch', daemon: version, client: '9.9.9' },
    });
    const again = await runRipple(['agent', 'add', 'intruder'], operatorEnvironment(daemon));
    expect(again.exitCode).toBe(0);
  });

  it('refuses an operator request without a version as a version mismatch', async () => {
    const response = await fetchDirectly(operatorUrl(daemon, '/operator/agents'), {
      method: 'POST',
      headers: { authorization: `Bearer ${operatorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'versionless' }),
    });

    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body).toMatchObject({ error: { code: 'version_mismatch', daemon: version } });
    expect(body).not.toHaveProperty('error.client');
  });

  it('answers an operator route it does not have with route_unknown', async () => {
    const response = await fetchDirectly(operatorUrl(daemon, '/operator/teleport'), {
      method: 'POST',
      headers: { authorization: `Bearer ${operatorToken}`, 'ripple-version': version },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: {
        code: 'route_unknown',
        message: 'The Ripple daemon has no route POST /operator/teleport.',
      },
    });
  });

  it('refuses a second daemon on the same data directory with exit 1, leaving the first one running', async () => {
    const second = await runRipple(['serve', '--port', '0', '--data-dir', daemon.dataDirectory]);

    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain(
      'database is locked. Another ripple serve is using this data directory.',
    );
    expect(await readOperatorTokenFile(daemon.dataDirectory)).toEqual({
      token: operatorToken,
      port: Maybe.some(daemon.port),
    });
  });

  it('refuses to listen on a port that is already taken, with exit 1 and no operator token', async () => {
    const directory = await createDataDirectory();

    const second = await runRipple([
      'serve',
      '--port',
      String(daemon.port),
      '--data-dir',
      directory,
    ]);

    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain(`Cannot listen on 127.0.0.1:${daemon.port}`);
    expect(second.stderr).not.toContain('hooks');
    expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
    await removeDataDirectory(directory);
  });
});

describe('Starting and stopping the daemon', () => {
  it('refuses a data directory that other users can open, with exit 1 and no operator token', async () => {
    const directory = await createDataDirectory();
    await chmod(directory, 0o755);

    const serve = await runRipple(['serve', '--port', '0', '--data-dir', directory]);

    expect(serve.exitCode).toBe(1);
    expect(serve.stderr).not.toContain('hooks');
    expect(serve.stderr).toContain(
      `The data directory ${directory} is open to other users (mode 755).`,
    );
    expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
    await removeDataDirectory(directory);
  });

  // A listener of its own binds the port only once the daemon has let it go.
  const portIsFree = (port: number) => {
    try {
      Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response() }).stop(true);
      return true;
    } catch {
      return false;
    }
  };

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'exits 0 on %s, freeing its port and deleting the operator token, keeping the agents',
    async (signal) => {
      const directory = await createDataDirectory();
      // Two process starts, not four: under load each start takes a large part of the test's 5 s (#361).
      const first = await startDaemon(directory);
      await callOperatorApi(first, 'POST', '/operator/agents', { name: 'kept' });

      const exitCode = await first.stop(signal);

      expect(exitCode).toBe(0);
      expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
      expect(await portIsFree(first.port)).toBe(true);
      const second = await startDaemon(directory);
      const agents = await callOperatorApi(second, 'GET', '/operator/agents');
      expect(agents.body).toEqual({ agents: [{ name: 'kept', status: 'active', waiting: false }] });
      await second.stop();
      await removeDataDirectory(directory);
    },
  );
});

// SIGHUP stops the daemon only when its stdout is a terminal, which closing sends it; detached,
// as under nohup, the disposition it inherited stands (ADR 0013).
describe('A daemon and SIGHUP', () => {
  it('stops cleanly, removing its operator token, when the terminal it runs in closes', async () => {
    const directory = await createDataDirectory();
    try {
      const child = tracked(
        Bun.spawn([process.execPath, entryPoint, 'serve', '--port', '0', '--data-dir', directory], {
          env: process.env,
          terminal: { cols: 120, rows: 24, data: () => undefined },
        } as Parameters<typeof Bun.spawn>[1]),
      );
      const token = operatorTokenPath(directory);
      const deadline = performance.now() + settleDeadlineMs;
      while (!(await Bun.file(token).exists()) && performance.now() < deadline) {
        await Bun.sleep(20);
      }
      const startedWithToken = await Bun.file(token).exists();

      (child as unknown as { terminal: { close: () => void } }).terminal.close();
      const exitCode = await child.exited;

      expect(startedWithToken).toBe(true);
      expect(exitCode).toBe(0);
      expect(await Bun.file(token).exists()).toBe(false);
    } finally {
      await removeDataDirectory(directory);
    }
  });

  it('keeps serving through SIGHUP under nohup, and stops cleanly on SIGTERM even with a SIGHUP during the stop', async () => {
    const directory = await createDataDirectory();
    try {
      const daemon = await startDaemon(directory, { prefix: ['nohup'] });

      process.kill(daemon.pid, 'SIGHUP');
      const listed = await callOperatorApi(daemon, 'GET', '/operator/agents');
      // One SIGTERM only: the daemon stops listening at the first, so a second one would end it
      // with the default action, as ADR 0013 intends for a stop that hangs (#20).
      const stopped = daemon.stop('SIGTERM');
      process.kill(daemon.pid, 'SIGHUP');
      const exitCode = await stopped;

      expect(listed.body).toEqual({ agents: [] });
      expect(exitCode).toBe(0);
      expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
    } finally {
      await removeDataDirectory(directory);
    }
  });
});

describe('An operator command without a daemon', () => {
  it('exits 3 and says to start the daemon when no daemon runs on the data directory', async () => {
    const directory = await createDataDirectory();

    const added = await runRipple(['agent', 'add', 'builder-1'], { RIPPLE_DATA_DIR: directory });

    expect(added.exitCode).toBe(3);
    expect(added.stderr).toBe(
      `No Ripple daemon is running on ${directory}. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.\n`,
    );
    await removeDataDirectory(directory);
  });

  it('exits 1 with the plain reason when the data directory is a file', async () => {
    const directory = await createDataDirectory();
    const file = join(directory, 'a-file');
    await Bun.write(file, '');

    const added = await runRipple(['agent', 'list'], { RIPPLE_DATA_DIR: file });

    expect(added.exitCode).toBe(1);
    expect(added.stderr).toMatch(/^Cannot read \S+operator\.token: ENOTDIR/);
    await removeDataDirectory(directory);
  });

  it('exits 3 when the daemon left a token behind but nothing answers at the port', async () => {
    const directory = await createDataDirectory();
    await Bun.write(operatorTokenPath(directory), `rpo_${'A'.repeat(43)}\n1\n`);

    const added = await runRipple(['agent', 'add', 'builder-1'], {
      RIPPLE_DATA_DIR: directory,
      RIPPLE_PORT: '1',
    });

    expect(added.exitCode).toBe(3);
    expect(added.stderr).toBe(
      'Cannot reach the Ripple daemon at http://127.0.0.1:1. Start it with ripple serve.\n',
    );
    await removeDataDirectory(directory);
  });
});

// A listener in the test that counts the requests it receives: the port an operator command is
// aimed at when it is not the one its daemon recorded. Given a daemon, it relays each request to it.
const startStandIn = (relayTo?: RunningDaemon) => {
  const counted = { requests: 0 };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      counted.requests += 1;
      if (relayTo === undefined) {
        return Response.json({});
      }
      const { pathname, search } = new URL(request.url);
      return fetchDirectly(`http://127.0.0.1:${relayTo.port}${pathname}${search}`, {
        method: request.method,
        headers: request.headers,
        body: request.body,
      });
    },
  });
  return { port: server.port ?? 0, counted, stop: () => server.stop(true) };
};

const wrongPortRefusal = (directory: string, recorded: number, aimed: number) =>
  `The Ripple daemon on ${directory} started on port ${recorded}, not ${aimed}: nothing was sent. Set RIPPLE_PORT=${recorded}, or restart the daemon on port ${aimed}.\n`;

const noPortRefusal = (directory: string) =>
  `The Ripple daemon on ${directory} did not record its port: nothing was sent. Restart the daemon with this binary: stop ripple serve, then start it again.\n`;

describe('An operator command aimed at another port than its daemon recorded', () => {
  let daemon: RunningDaemon;
  let agentToken: string;
  const standIn = startStandIn();

  beforeAll(async () => {
    daemon = await startDaemon();
    agentToken = (
      await runRipple(['agent', 'add', 'builder-1'], operatorEnvironment(daemon))
    ).stdout.trim();
  });

  beforeEach(() => {
    standIn.counted.requests = 0;
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
    await standIn.stop();
  });

  const aimedAtStandIn = () => ({
    RIPPLE_DATA_DIR: daemon.dataDirectory,
    RIPPLE_PORT: String(standIn.port),
  });

  it.each([
    ['agent rotate', ['agent', 'rotate', 'builder-1']],
    ['inspect inbox', ['inspect', 'inbox', 'builder-1']],
    ['watch', ['watch']],
  ])('ripple %s exits 1, names the recorded port and sends nothing', async (_command, args) => {
    const run = await runRipple(args, aimedAtStandIn());

    expect(run).toEqual({
      stdout: '',
      stderr: wrongPortRefusal(daemon.dataDirectory, daemon.port, standIn.port),
      exitCode: 1,
    });
    expect(standIn.counted.requests).toBe(0);
  });

  it('rotates nothing through a listener that would relay it: the agent token still opens /mcp', async () => {
    const relay = startStandIn(daemon);

    const run = await runRipple(['agent', 'rotate', 'builder-1'], {
      RIPPLE_DATA_DIR: daemon.dataDirectory,
      RIPPLE_PORT: String(relay.port),
    });
    await relay.stop();

    const client = await connectAgent(daemon, agentToken, 'modern');
    const result = await client.callTool({ name: 'agents', arguments: {} });
    await client.close();
    expect(run.exitCode).toBe(1);
    expect(relay.counted.requests).toBe(0);
    expect(result.structuredContent).toMatchObject({ you: 'builder-1' });
  });
});

describe('An operator command where a proxy variable is set', () => {
  it.each(['HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'])(
    'reaches the daemon directly, ignoring %s',
    async (variable) => {
      const daemon = await startDaemon();
      const proxy = startStandIn();

      const run = await runRipple(['agent', 'list'], {
        ...operatorEnvironment(daemon),
        NO_PROXY: '',
        no_proxy: '',
        [variable]: `http://127.0.0.1:${proxy.port}`,
      });
      await proxy.stop();
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);

      expect(run.exitCode).toBe(0);
      expect(proxy.counted.requests).toBe(0);
    },
  );
});

describe('An operator command where Bun is asked to log every fetch', () => {
  it('prints no request, and so never the operator token', async () => {
    const daemon = await startDaemon();
    const { token } = await readOperatorTokenFile(daemon.dataDirectory);

    const run = await runRipple(['agent', 'list'], {
      ...operatorEnvironment(daemon),
      BUN_CONFIG_VERBOSE_FETCH: 'curl',
    });
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);

    expect(run.exitCode).toBe(0);
    // Booleans, so that a failure never prints the token.
    expect(run.stderr.includes(token)).toBe(false);
    expect(run.stderr.includes('/operator/agents')).toBe(false);
  });
});

describe('The recovery an operator command prints when it sends nothing', () => {
  it('reaches the daemon both ways it names: RIPPLE_PORT set to the recorded port, and a restart on the aimed port', async () => {
    const directory = await createDataDirectory();
    const first = await startDaemon(directory);
    const standIn = startStandIn();
    const aimed = standIn.port;

    const refused = await runRipple(['agent', 'list'], {
      RIPPLE_DATA_DIR: directory,
      RIPPLE_PORT: String(aimed),
    });
    await standIn.stop();
    const withRecordedPort = await runRipple(['agent', 'list'], {
      RIPPLE_DATA_DIR: directory,
      RIPPLE_PORT: String(first.port),
    });
    await first.stop();
    const restarted = await startDaemon(undefined, {
      bare: true,
      args: ['--port', String(aimed), '--data-dir', directory],
    });
    const again = await runRipple(['agent', 'list'], {
      RIPPLE_DATA_DIR: directory,
      RIPPLE_PORT: String(aimed),
    });
    await restarted.stop();
    await removeDataDirectory(directory);

    expect(refused).toEqual({
      stdout: '',
      stderr: wrongPortRefusal(directory, first.port, aimed),
      exitCode: 1,
    });
    expect(standIn.counted.requests).toBe(0);
    expect([withRecordedPort.exitCode, again.exitCode]).toEqual([0, 0]);
  });

  it('reaches the daemon once it is restarted, after a file from an older daemon', async () => {
    const directory = await createDataDirectory();
    await Bun.write(operatorTokenPath(directory), `rpo_${'A'.repeat(43)}\n`);
    const standIn = startStandIn();

    const environment = { RIPPLE_DATA_DIR: directory, RIPPLE_PORT: String(standIn.port) };

    const refused = await runRipple(['agent', 'list'], environment);
    await standIn.stop();
    const daemon = await startDaemon(undefined, {
      bare: true,
      args: ['--port', String(standIn.port), '--data-dir', directory],
    });
    const again = await runRipple(['agent', 'list'], environment);
    await daemon.stop();
    await removeDataDirectory(directory);

    expect(refused).toEqual({ stdout: '', stderr: noPortRefusal(directory), exitCode: 1 });
    expect(standIn.counted.requests).toBe(0);
    expect(again.exitCode).toBe(0);
  });
});

describe('A daemon that does not start in time', () => {
  it('fails saying it timed out and for how long it waited, and leaves no process', async () => {
    const dataDirectory = await createDataDirectory();
    try {
      await expect(startDaemon(dataDirectory, { startTimeoutMs: 1 })).rejects.toThrow(
        'daemon did not start within 1 ms',
      );
    } finally {
      await removeDataDirectory(dataDirectory);
    }
  });
});
