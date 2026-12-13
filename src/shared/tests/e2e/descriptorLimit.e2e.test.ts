import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { connect, type Socket } from 'node:net';
import {
  createDataDirectory,
  e2eTimeoutMs,
  logOnceItShows,
  removeDataDirectory,
  startDaemon,
} from './daemonProcess';

setDefaultTimeout(e2eTimeoutMs);

describe('A daemon that runs short of file descriptors', () => {
  const held: Socket[] = [];
  let directory: string | undefined;

  afterEach(async () => {
    for (const socket of held.splice(0)) {
      socket.destroy();
    }
    if (directory !== undefined) {
      await removeDataDirectory(directory);
    }
  });

  it('logs the count and the limit (#209)', async () => {
    directory = await createDataDirectory();
    const daemon = await startDaemon(directory, { limit: 48 });
    for (let i = 0; i < 40; i++) {
      held.push(connect(daemon.port, '127.0.0.1'));
    }
    const line = await logOnceItShows(daemon, 'file descriptors are open');
    expect(line).toMatch(/ripple: \d+ of 48 file descriptors are open/);
    for (const socket of held.splice(0)) {
      socket.destroy();
    }
    await daemon.stop();
  });
});
