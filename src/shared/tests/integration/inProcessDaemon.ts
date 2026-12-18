import type { Database } from 'bun:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { HookSet } from '@/messaging/domain/value-objects/HookSet';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { Wake } from '@/shared/infrastructure/daemon/daemonSettings';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { listen } from '@/shared/infrastructure/daemon/serveDaemon';
import { Factory } from '@/shared/infrastructure/factory';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { openStore } from '@/shared/infrastructure/sqlite/openStore';
import type { RunningDaemon } from '@/shared/tests/e2e/daemonProcess';
import { version } from '../../../../package.json' with { type: 'json' };

export { version };

// The running daemon, and a fetch that hands a request to its handler in this process, with no
// socket: seeding over /mcp opens no connection (#412). The client under test keeps real TCP.
export type InProcessDaemon = RunningDaemon & {
  fetch: (input: string | URL, init?: RequestInit) => Promise<Response>;
  // Registers an agent for a test to seed with, over the socketless fetch, and gives its token.
  addAgent: (name: string) => Promise<string>;
  // The store, for a test to arrange what no request can make yet, such as a rewritten body.
  store: Database;
};

// A fault the real handler cannot produce, put around it: `next` is the real handler's answer.
export type Around = (request: Request, next: () => Promise<Response>) => Promise<Response>;

const passThrough: Around = (_request, next) => next();

// The wake paths it binds, `in-session` by default, and how its transaction is made.
type InProcessOptions = {
  wake?: readonly Wake[];
  transactionOf?: (store: Database) => Transaction;
};

// Each request opens a new connection, which stays in TIME_WAIT for about 30 s: a request loop
// that never ends, as a mutant makes one, fills the host's ephemeral ports (#412). So past its
// budget of operator requests, counted over the daemon's life, it refuses every one, which ends
// the loop. Seeding over /mcp is not counted.
const withBudget = (around: Around, budget: number): Around => {
  let requests = 0;
  return (request, next) => {
    if (!new URL(request.url).pathname.startsWith('/operator/')) {
      return around(request, next);
    }
    requests += 1;
    if (requests > budget) {
      return Promise.resolve(
        Response.json(
          {
            error: {
              code: 'too_many_requests',
              message: `The in-process daemon refused operator request ${requests}: more than ${budget}, so a request loop never ended.`,
            },
          },
          { status: 429 },
        ),
      );
    }
    return around(request, next);
  };
};

// The daemon's real request handler over a migrated store, in memory unless a path is given,
// served in this process on a free loopback port as `ripple serve` serves it, with its operator
// token written beside a data directory of its own. Start it in beforeEach and stop it in afterEach,
// so a failing test leaves nothing: what a beforeAll or afterAll runs falls between tests, where the
// mutation runner cannot credit its coverage to any test (#58). A test process that is killed
// leaves its directory.
export const startInProcessDaemon = async (
  around = passThrough,
  budget = 200,
  hookSet: HookSet = Factory.defaultHooks(),
  storePath = ':memory:',
  { wake = ['in-session'], transactionOf }: InProcessOptions = {},
): Promise<InProcessDaemon> => {
  const bounded = withBudget(around, budget);
  const dataDirectory = await mkdtemp(join(tmpdir(), 'ripple-in-process-'));
  const store = openStore(storePath, migrations);
  const operatorToken = OperatorToken.generate();
  // The in-session wake path reaches only an agent that holds a news request, so it serves the
  // news tool and changes nothing for the rest.
  const handler = Factory.createDaemonRequestHandler(
    store,
    operatorToken,
    version,
    wake,
    { hookSet, folder: dataDirectory },
    transactionOf,
  );
  const server = listen(
    { handle: (request, bunServer) => bounded(request, () => handler.handle(request, bunServer)) },
    0,
  );
  // Bun leaves the port undefined only on a unix socket; this TCP listener always has one.
  const port = server.port ?? 0;
  const stop = async () => {
    await server.stop(true);
    await handler.close();
    store.close();
    await rm(dataDirectory, { recursive: true, force: true });
    return 0;
  };
  const serveWithoutSocket: InProcessDaemon['fetch'] = (input, init) => {
    const request = new Request(String(input), init);
    // What a client sends over TCP: the Host of the URL it asks.
    request.headers.set('host', new URL(request.url).host);
    // The handler uses only the idle timeout of the server, which a socketless request has not.
    return bounded(request, () => handler.handle(request, { timeout: () => {} }));
  };
  try {
    await operatorToken.writeTo(dataDirectory, port);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    port,
    dataDirectory,
    // It serves from the test's own process.
    pid: process.pid,
    log: () => '',
    stop,
    kill: () => void stop(),
    fetch: serveWithoutSocket,
    store,
    addAgent: async (name) => {
      const response = await serveWithoutSocket(`http://127.0.0.1:${port}/operator/agents`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${operatorToken.toPrimitives()}`,
          'ripple-version': version,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name }),
      });
      return String(Object(await response.json()).token);
    },
  };
};

// An agent's MCP client, as connectAgent makes one, over the daemon's socketless fetch.
export const connectInProcess = async (
  daemon: InProcessDaemon,
  token: string,
  era: 'modern' | 'legacy' = 'modern',
): Promise<Client> => {
  const client = new Client(
    { name: 'ripple-in-process', version: '0.0.0' },
    era === 'modern'
      ? { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      : { supportedProtocolVersions: ['2025-06-18'] },
  );
  const transport = new StreamableHTTPClientTransport(new URL(daemon.mcpUrl), {
    fetch: daemon.fetch,
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  await client.listTools();
  return client;
};
