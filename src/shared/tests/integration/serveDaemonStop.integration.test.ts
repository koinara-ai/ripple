import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DaemonRequestHandler } from '@/shared/infrastructure/daemon/DaemonRequestHandler';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { serveDaemon } from '@/shared/infrastructure/daemon/serveDaemon';

const accepts = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

describe('A daemon told to stop', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-stop-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('has removed its operator token by the time it stops listening (#325)', async () => {
    // A slow removal widens the window the bug leaves: the listener gone, the token still there.
    const removeFrom = OperatorToken.prototype.removeFrom;
    const slow = spyOn(OperatorToken.prototype, 'removeFrom').mockImplementation(async function (
      this: OperatorToken,
      ...args
    ) {
      await Bun.sleep(150);
      return removeFrom.apply(this, args);
    });
    // Port 0: a random port in the ephemeral range collides with some test's client socket (#461).
    const stopped = serveDaemon({
      dataDirectory: directory,
      port: 0,
      version: 'test',
      announcements: [],
      createRequestHandler: () =>
        new DaemonRequestHandler({
          authenticateAgent: async () => 'nobody',
          markAgentSeen: async () => {},
          serveMcp: async () => new Response(null),
          serveOperator: async () => new Response(null),
          closeMcp: async () => {},
        }),
    });
    while (!(await Bun.file(OperatorToken.pathIn(directory)).exists())) {
      await Bun.sleep(5);
    }
    const token = await Bun.file(OperatorToken.pathIn(directory)).text();
    const port = OperatorToken.parseFile(token).port.getOrThrow();

    process.emit('SIGTERM');
    while (await accepts(port)) {
      // keep asking until the listener is gone
    }

    expect(await Bun.file(OperatorToken.pathIn(directory)).exists()).toBe(false);
    await stopped;
    slow.mockRestore();
  });
});
