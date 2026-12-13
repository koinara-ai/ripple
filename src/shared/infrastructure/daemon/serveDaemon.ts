import type { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { openStore } from '@/shared/infrastructure/sqlite/openStore';
import type { DaemonRequestHandler } from './DaemonRequestHandler';
import { OperatorToken } from './OperatorToken';
import { preparePrivateDataDirectory } from './preparePrivateDataDirectory';
import { softLimit, watchDescriptors } from './watchDescriptors';

// `ripple serve` (ADRs 0013, 0015, 0016): private umask and data directory, the store held
// exclusively, the loopback listener, then the operator token, then the startup lines: the
// announcements the command gives, then the line that says it serves.
// It runs in the foreground until SIGINT or SIGTERM.

export type ServeSettings = {
  dataDirectory: string;
  port: number;
  version: string;
  announcements: readonly string[];
  createRequestHandler: (store: Database, operatorToken: OperatorToken) => DaemonRequestHandler;
};

const openHeldStore = (path: string): Database => {
  try {
    return openStore(path, migrations);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const hint = reason.includes('database is locked')
      ? ' Another ripple serve is using this data directory.'
      : '';
    throw new Error(`Cannot open the store ${path}: ${reason}.${hint}`);
  }
};

// Exported so that the in-process test daemon serves with exactly these options.
export const listen = (handler: Pick<DaemonRequestHandler, 'handle'>, port: number) => {
  try {
    return Bun.serve({
      hostname: '127.0.0.1',
      port,
      // Never Bun's development error page: it would show a stack trace to any local caller.
      development: false,
      // Measured on Bun 1.4.5: with development off, a second process could bind the same port
      // and take half the requests, agent tokens included. The port must stay exclusive.
      reusePort: false,
      fetch: (request, server) => handler.handle(request, server),
      error: (error) => {
        console.error('ripple: a request failed:', error);
        return new Response(null, { status: 500 });
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot listen on 127.0.0.1:${port}: ${reason}`);
  }
};

const waitForStopSignal = () =>
  new Promise<void>((resolve) => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });

const listenOrRelease = (handler: DaemonRequestHandler, port: number, store: Database) => {
  try {
    return listen(handler, port);
  } catch (error) {
    store.close();
    throw error;
  }
};

export const serveDaemon = async (settings: ServeSettings): Promise<void> => {
  const { dataDirectory, port, version } = settings;
  if (process.platform !== 'win32') {
    process.umask(0o077);
  }
  await preparePrivateDataDirectory(dataDirectory);
  const store = openHeldStore(join(dataDirectory, 'ripple.db'));
  const operatorToken = OperatorToken.generate();
  const handler = settings.createRequestHandler(store, operatorToken);
  const server = listenOrRelease(handler, port, store);
  try {
    // Bun leaves the port undefined only on a unix socket; this TCP listener always has one.
    await operatorToken.writeTo(dataDirectory, server.port ?? port);
  } catch (error) {
    await server.stop(true);
    store.close();
    throw error;
  }
  for (const line of settings.announcements) {
    console.error(line);
  }
  console.error(
    `ripple ${version} serving http://127.0.0.1:${server.port}/mcp with data in ${dataDirectory}`,
  );
  const stopWatching = watchDescriptors(softLimit());
  await waitForStopSignal();
  stopWatching();
  // The token goes first: a request in the gap would find a token, then no listener, and be told
  // the daemon is unreachable instead of not running (#325).
  await operatorToken.removeFrom(dataDirectory);
  const stopped = server.stop();
  await handler.close();
  await stopped;
  store.close();
};
