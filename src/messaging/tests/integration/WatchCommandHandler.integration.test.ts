import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WatchCommandHandler } from '@/messaging/infrastructure/cli/WatchCommandHandler';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { stopForWriteError } from '@/shared/infrastructure/cli/stopForWriteError';

// A stand-in daemon holds the messages and answers in pages of two, so that the watch follows
// next_cursor; the client is real, and the watch polls every few milliseconds. Each poll, a request
// without last, runs onPoll with its number first, so a test decides what each poll finds.
describe('The watch command', () => {
  let directory: string;
  let held: Record<string, string>[] = [];
  let asked: string[] = [];
  let polls = 0;
  let onPoll: (poll: number) => void = () => {};
  let answersPolls = true;
  let answersLastTen = true;
  let refusesPolls = false;
  const watches: AbortController[] = [];
  const message = (index: number) => {
    const id = `msg_${String(index).padStart(20, '0')}`;
    return {
      id,
      kind: 'note',
      from: index % 2 === 0 ? 'coordinator' : 'builder-1',
      to: index % 2 === 0 ? 'builder-1' : 'builder-2',
      conversation: id,
      sent_at: `2026-12-11T09:30:${String(index).padStart(2, '0')}.000Z`,
      state: 'unread',
      body: `Message ${index}.`,
    };
  };
  const entriesOf = (first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, offset) => {
      const index = first + offset;
      const { id, from, to, sent_at } = message(index);
      return `${sent_at}  ${id}  note  ${from} -> ${to}  conversation ${id}\n    Message ${index}.\n\n`;
    }).join('');
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const { pathname, search, searchParams } = new URL(request.url);
      asked.push(`${pathname}${search}`);
      const last = searchParams.get('last');
      if (last !== null) {
        if (!answersLastTen) {
          return new Promise<Response>(() => {});
        }
        return Response.json({ messages: held.slice(-Number(last)) });
      }
      polls += 1;
      onPoll(polls);
      if (!answersPolls) {
        return new Promise<Response>(() => {});
      }
      if (refusesPolls) {
        return Response.json(
          { error: { code: 'invalid_argument', message: 'The daemon refused the poll.' } },
          { status: 400 },
        );
      }
      const cursor = searchParams.get('cursor');
      const after = held.slice(held.findIndex((candidate) => candidate.id === cursor) + 1);
      const page = after.slice(0, 2);
      return Response.json({
        messages: page,
        ...(after.length > 2 ? { next_cursor: page.at(-1)?.id } : {}),
      });
    },
  });
  const startWatch = (pollIntervalMilliseconds = 5) => {
    const stop = new AbortController();
    watches.push(stop);
    const output = { writes: [] as string[], stderr: '' };
    const done = new WatchCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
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

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-watch-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n${server.port}\n`);
  });

  // A test that fails mid-watch must not leave it polling into the next one.
  afterEach(() => {
    for (const watch of watches.splice(0)) {
      watch.abort();
    }
    held = [];
    asked = [];
    polls = 0;
    onPoll = () => {};
    answersPolls = true;
    answersLastTen = true;
    refusesPolls = false;
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('prints the last ten messages in one write, then the messages of every page that follows in one more', async () => {
    held = Array.from({ length: 12 }, (_, index) => message(index + 1));
    onPoll = (poll) => {
      if (poll === 1) {
        held.push(message(13), message(14), message(15));
      }
    };
    const watch = startWatch();

    await until(() => watch.output.writes.length === 2);
    watch.stop();
    await watch.done;

    expect(watch.output).toEqual({
      writes: [entriesOf(3, 12), entriesOf(13, 15)],
      stderr: `Watching the messages of the Ripple daemon at http://127.0.0.1:${server.port}. Stop with Ctrl-C.\n`,
    });
    expect(asked.slice(0, 3)).toEqual([
      '/operator/messages?last=10',
      `/operator/messages?cursor=${message(12).id}`,
      `/operator/messages?cursor=${message(14).id}`,
    ]);
  });

  it('asks for the messages from the first while it has printed none', async () => {
    onPoll = (poll) => {
      if (poll === 1) {
        held.push(message(1));
      }
    };
    const watch = startWatch();

    await until(() => watch.output.writes.length === 1);
    watch.stop();
    await watch.done;

    expect(watch.output.writes).toEqual([entriesOf(1, 1)]);
    expect(asked.slice(0, 2)).toEqual(['/operator/messages?last=10', '/operator/messages']);
  });

  it('keeps its place through polls that bring nothing, so it prints each message once', async () => {
    held = Array.from({ length: 12 }, (_, index) => message(index + 1));
    onPoll = (poll) => {
      if (poll === 3) {
        held.push(message(13));
      }
    };
    const watch = startWatch();

    await until(() => polls >= 5);
    watch.stop();
    await watch.done;

    expect(watch.output.writes).toEqual([entriesOf(3, 12), entriesOf(13, 13)]);
    expect(asked.slice(0, 5)).toEqual([
      '/operator/messages?last=10',
      `/operator/messages?cursor=${message(12).id}`,
      `/operator/messages?cursor=${message(12).id}`,
      `/operator/messages?cursor=${message(12).id}`,
      `/operator/messages?cursor=${message(13).id}`,
    ]);
  });

  it('stops when asked to while a poll is still unanswered', async () => {
    answersPolls = false;
    const watch = startWatch();
    await until(() => polls === 1);

    watch.stop();
    const ending = await Promise.race([
      watch.done.then(() => 'stopped'),
      Bun.sleep(1_000).then(() => 'still waiting'),
    ]);

    expect(ending).toBe('stopped');
  });

  it('stops when asked to while the last ten are still unanswered', async () => {
    answersLastTen = false;
    const watch = startWatch();
    await until(() => asked.length === 1);

    watch.stop();
    const ending = await Promise.race([
      watch.done.then(() => 'stopped'),
      Bun.sleep(1_000).then(() => 'still waiting'),
    ]);

    expect(ending).toBe('stopped');
  });

  it('stops when asked to between two polls, without waiting for the next', async () => {
    const watch = startWatch(60_000);
    await until(() => watch.output.stderr !== '');

    watch.stop();
    const ending = await Promise.race([
      watch.done.then(() => 'stopped'),
      Bun.sleep(1_000).then(() => 'still waiting'),
    ]);

    expect(ending).toBe('stopped');
  });

  it("fails with the daemon's refusal when a poll is refused", async () => {
    refusesPolls = true;
    const watch = startWatch();

    await expect(watch.done).rejects.toMatchObject({
      exitCode: 1,
      message: 'The daemon refused the poll.',
    });
  });

  it('ends quietly when the reader of its output has gone', async () => {
    const watch = startWatch();
    await until(() => polls === 1);

    watch.failToWrite(Object.assign(new Error('broken pipe'), { code: 'EPIPE' }));

    expect(await watch.done).toEqual({ stdout: '', stderr: '' });
  });

  it('fails with one line when its output cannot be written', async () => {
    const watch = startWatch();
    await until(() => polls === 1);

    watch.failToWrite(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));

    await expect(watch.done).rejects.toMatchObject({
      exitCode: 1,
      message: 'Cannot write the output: no space left on device.',
    });
  });
});
