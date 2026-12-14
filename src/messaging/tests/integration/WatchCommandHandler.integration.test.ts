import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import { WatchCommandHandler } from '@/messaging/infrastructure/cli/WatchCommandHandler';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { stopForWriteError } from '@/shared/infrastructure/cli/stopForWriteError';
import {
  type Around,
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

type Receipt = { id: string; sent_at: string };

// The watch against the daemon's real request handler, served in this process, polling every few
// milliseconds. The coordinator sends builder-1 numbered notes. Around the handler, every poll (a
// request of the messages without last) is counted, and a test may hold the polls unanswered.
describe('The watch command', () => {
  let daemon: InProcessDaemon;
  let polls = 0;
  let holdsPolls = false;
  const countPolls: Around = (request, next) => {
    const url = new URL(request.url);
    if (url.pathname !== '/operator/messages' || url.searchParams.has('last')) {
      return next();
    }
    polls += 1;
    return holdsPolls ? new Promise<Response>(() => {}) : next();
  };
  let coordinator: Client;
  const watches: AbortController[] = [];
  const sent: Receipt[] = [];
  const send = async (count: number) => {
    for (let index = 0; index < count; index += 1) {
      const result = await coordinator.callTool({
        name: 'send',
        arguments: { to: 'builder-1', kind: 'note', body: `Message ${sent.length + 1}.` },
      });
      sent.push(Object(result.structuredContent));
    }
  };
  // The entries of the notes from the first to the last, counted from 1.
  const entriesOf = (first: number, last: number) =>
    sent
      .slice(first - 1, last)
      .map(
        ({ id, sent_at }, offset) =>
          `${sent_at}  ${id}  note  coordinator -> builder-1  conversation ${id}\n    Message ${first + offset}.\n\n`,
      )
      .join('');
  const startWatch = ({ pollIntervalMilliseconds = 5, clientVersion = version } = {}) => {
    const stop = new AbortController();
    watches.push(stop);
    const output = { writes: [] as string[], stderr: '' };
    const done = new WatchCommandHandler(
      new DaemonClient(daemon.dataDirectory, daemon.port, clientVersion),
      pollIntervalMilliseconds,
    ).watch(
      {
        stdout: (text) => {
          output.writes.push(text);
        },
        stderr: (text) => {
          output.stderr += text;
        },
      },
      stop.signal,
    );
    return {
      output,
      done,
      stop: () => stop.abort(),
      failToWrite: (error: Error) => stopForWriteError(stop, error),
    };
  };
  const until = async (holds: () => boolean) => {
    const deadline = Date.now() + 2_000;
    while (!holds() && Date.now() < deadline) {
      await Bun.sleep(5);
    }
  };

  beforeEach(async () => {
    daemon = await startInProcessDaemon(countPolls);
    coordinator = await connectInProcess(daemon, await daemon.addAgent('coordinator'));
    await daemon.addAgent('builder-1');
  });

  // A test that fails mid-watch must not leave it polling into the next one.
  afterEach(async () => {
    for (const watch of watches.splice(0)) {
      watch.abort();
    }
    sent.length = 0;
    polls = 0;
    holdsPolls = false;
    await coordinator.close();
    await daemon.stop();
  });

  it('prints the last ten messages in one write, then each message sent later once', async () => {
    await send(12);
    const watch = startWatch();
    await until(() => watch.output.writes.length === 1);
    await send(1);
    await until(() => watch.output.writes.length === 2);
    await send(1);

    await until(() => watch.output.writes.length === 3);
    watch.stop();
    await watch.done;

    expect(watch.output).toEqual({
      writes: [entriesOf(3, 12), entriesOf(13, 13), entriesOf(14, 14)],
      stderr: `Watching the messages of the Ripple daemon at http://127.0.0.1:${daemon.port}. Stop with Ctrl-C.\n`,
    });
  });

  it('prints a body with its bidi and line separator characters escaped, an emoji as it is', async () => {
    const character = (code: number) => String.fromCodePoint(code);
    const emoji = [0x1f469, 0x200d, 0x1f4bb].map(character).join('');
    const body = `${character(0x202e)}a${character(0x2066)}b${character(0x2028)}c ${emoji}`;
    const result = await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder-1', kind: 'note', body },
    });
    const { id } = Object(result.structuredContent) as Receipt;
    const watch = startWatch();

    await until(() => watch.output.writes.length === 1);
    watch.stop();
    await watch.done;

    expect(watch.output.writes[0]).toContain(`${id}  note`);
    expect(watch.output.writes[0]).toContain(`\n    \\u202ea\\u2066b\\u2028c ${emoji}\n`);
  });

  it('prints the messages from the first while it has printed none', async () => {
    const watch = startWatch();
    await until(() => watch.output.stderr !== '');
    await send(1);

    await until(() => watch.output.writes.length === 1);
    watch.stop();
    await watch.done;

    expect(watch.output.writes).toEqual([entriesOf(1, 1)]);
  });

  it('keeps its place through polls that bring nothing, so it prints each message once', async () => {
    await send(12);
    const watch = startWatch();
    await until(() => polls >= 3);
    await send(1);

    await until(() => watch.output.writes.length === 2);
    watch.stop();
    await watch.done;

    expect(watch.output.writes).toEqual([entriesOf(3, 12), entriesOf(13, 13)]);
  });

  // A stop that never ends fails the test by its timeout.
  it('stops when asked to while a poll is still unanswered', async () => {
    holdsPolls = true;
    const watch = startWatch();
    await until(() => polls === 1);

    watch.stop();

    expect(await watch.done).toEqual({ stdout: '', stderr: '' });
  });

  it('stops when asked to before its first request is answered', async () => {
    const watch = startWatch();

    watch.stop();

    expect(await watch.done).toEqual({ stdout: '', stderr: '' });
    expect(watch.output.stderr).toBe('');
  });

  it('stops when asked to between two polls, without waiting for the next', async () => {
    const watch = startWatch({ pollIntervalMilliseconds: 60_000 });
    await until(() => watch.output.stderr !== '');

    watch.stop();

    expect(await watch.done).toEqual({ stdout: '', stderr: '' });
  });

  it("fails with the daemon's refusal", async () => {
    const watch = startWatch({ clientVersion: '0.0.1' });

    await expect(watch.done).rejects.toMatchObject({
      exitCode: 1,
      message: `This ripple is 0.0.1, but the daemon at http://127.0.0.1:${daemon.port} runs ${version}. Restart the daemon with this binary: stop ripple serve, then start it again.`,
    });
  });

  it('ends quietly when the reader of its output has gone', async () => {
    const watch = startWatch();
    await until(() => watch.output.stderr !== '');

    watch.failToWrite(Object.assign(new Error('broken pipe'), { code: 'EPIPE' }));

    expect(await watch.done).toEqual({ stdout: '', stderr: '' });
  });

  it('fails with one line when its output cannot be written', async () => {
    const watch = startWatch();
    await until(() => watch.output.stderr !== '');

    watch.failToWrite(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));

    await expect(watch.done).rejects.toMatchObject({
      exitCode: 1,
      message: 'Cannot write the output: no space left on device.',
    });
  });
});
