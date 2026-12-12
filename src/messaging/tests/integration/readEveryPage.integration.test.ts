import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEveryPage } from '@/messaging/infrastructure/cli/readEveryPage';
import { Maybe } from '@/shared/domain/Maybe';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { serveStandInDaemon } from '@/shared/tests/integration/standInDaemon';

// A stand-in daemon pages five messages two at a time; the client is real.
describe('Reading every page of a list', () => {
  let directory: string;
  let asked: string[] = [];
  // The page after this cursor is never answered.
  let hangsAfter: string | null = null;
  const ids = ['a', 'b', 'c', 'd', 'e'].map((letter) => `msg_000000000000000000${letter}0`);
  const server = serveStandInDaemon((request) => {
    const { pathname, search, searchParams } = new URL(request.url);
    asked.push(`${pathname}${search}`);
    if (hangsAfter !== null && searchParams.get('cursor') === hangsAfter) {
      return new Promise<Response>(() => {});
    }
    const after = ids.slice(ids.indexOf(searchParams.get('cursor') ?? '') + 1);
    const page = after.slice(0, 2);
    return Response.json({
      messages: page.map((id) => ({ id })),
      ...(after.length > 2 ? { next_cursor: page.at(-1) } : {}),
    });
  });
  const client = () => new DaemonClient(directory, server.port ?? 0, '1.2.3');
  const idsOf = (messages: { readText: (field: string) => string }[]) =>
    messages.map((message) => message.readText('id'));

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-pages-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n${server.port}\n`);
  });

  beforeEach(() => {
    asked = [];
    hangsAfter = null;
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('reads from the first message to the last page, following next_cursor', async () => {
    const messages = await readEveryPage(client(), '/operator/messages');

    expect(idsOf(messages)).toEqual(ids);
    expect(asked).toEqual([
      '/operator/messages',
      `/operator/messages?cursor=${ids[1]}`,
      `/operator/messages?cursor=${ids[3]}`,
    ]);
  });

  it('starts after the message it is given', async () => {
    const messages = await readEveryPage(client(), '/operator/messages', {
      after: Maybe.some(String(ids[2])),
    });

    expect(idsOf(messages)).toEqual(ids.slice(3));
  });

  it('asks every page with the parameters it is given, the cursor added to them', async () => {
    await readEveryPage(client(), '/operator/agents/builder-1/search', {
      parameters: [
        ['text', 'parser bug'],
        ['kind', 'note'],
      ],
    });

    expect(asked).toEqual([
      '/operator/agents/builder-1/search?text=parser+bug&kind=note',
      `/operator/agents/builder-1/search?text=parser+bug&kind=note&cursor=${ids[1]}`,
      `/operator/agents/builder-1/search?text=parser+bug&kind=note&cursor=${ids[3]}`,
    ]);
  });

  it('stops when its signal aborts while a later page is still unanswered', async () => {
    hangsAfter = String(ids[1]);
    const stop = new AbortController();
    const reading = readEveryPage(client(), '/operator/messages', { signal: stop.signal });
    while (asked.length < 2) {
      await Bun.sleep(1);
    }

    stop.abort();
    const ending = await Promise.race([
      reading.then(
        () => 'read',
        (error: unknown) => error,
      ),
      Bun.sleep(1_000).then(() => 'still waiting'),
    ]);

    expect(ending).toMatchObject({ name: 'AbortError' });
  });
});
