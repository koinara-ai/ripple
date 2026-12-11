import type { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { migrations } from '../sqlite/migrations';
import { openStore } from '../sqlite/openStore';
import type { DaemonRequestHandler } from './DaemonRequestHandler';
import { OperatorToken } from './OperatorToken';
import { preparePrivateDataDirectory } from './preparePrivateDataDirectory';

// `ripple serve` (ADRs 0013, 0015, 0016): private umask and data directory, the store held
// exclusively, the loopback listener, then the operator token, then the startup line.
// It runs in the foreground until SIGINT or SIGTERM.

export type ServeSettings = {
  dataDirectory: string;
  port: number;
  version: string;
  createRequestHandler: (store: Database, operatorToken: OperatorToken) => DaemonRequestHandler;
};

const openHeldStore = (path: string): Database => {
  try {
    return openStore(path, migrations);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot open the store ${path}: ${reason}. Is another ripple serve using this data directory?`,
    );
  }
};

const listen = (handler: DaemonRequestHandler, port: number) => {
  try {
    return Bun.serve({
      hostname: '127.0.0.1',
      port,
      fetch: (request, server) => handler.handle(request, server),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot listen on 127.0.0.1:${port}: ${reason}`);
  }
};

const nextStopSignal = () =>
  new Promise<void>((resolve) => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });

export const serveDaemon = async (settings: ServeSettings): Promise<void> => {
  const { dataDirectory, port, version } = settings;
  if (process.platform !== 'win32') {
    process.umask(0o077);
  }
  await preparePrivateDataDirectory(dataDirectory);
  const store = openHeldStore(join(dataDirectory, 'ripple.db'));
  const operatorToken = OperatorToken.generate();
  const server = listen(settings.createRequestHandler(store, operatorToken), port);
  await operatorToken.writeTo(dataDirectory);
  console.error(
    `ripple ${version} serving http://127.0.0.1:${server.port}/mcp with data in ${dataDirectory}`,
  );
  await nextStopSignal();
  const stopped = server.stop();
  await operatorToken.removeFrom(dataDirectory);
  await stopped;
  store.close();
};
