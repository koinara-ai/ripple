import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import { refusalOf, successOf } from '@/messaging/tests/e2e/toolCalls';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';

setDefaultTimeout(e2eTimeoutMs);

const eras = ['modern', 'legacy'] satisfies ProtocolEra[];

const register = async (daemon: RunningDaemon, name: string) =>
  (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();

const send = async (client: Client, to: string, body: string) =>
  successOf(await client.callTool({ name: 'send', arguments: { to, kind: 'note', body } }));

const askNews = (client: Client) => client.callTool({ name: 'news', arguments: {} });

// Whether a call has ended by now: a request held as it should be is still open.
const isHeld = async (call: Promise<unknown>) => {
  let ended = false;
  const end = () => {
    ended = true;
  };
  // A request still held when its client closes rejects then.
  void call.then(end, end);
  await Bun.sleep(300);
  return !ended;
};

// One daemon for the file, waking only through the in-session wake path.
describe('Waking through a wake path inside the session', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  const builderOf = async (name: string, era: ProtocolEra) => {
    const token = await register(daemon, name);
    return { token, client: await connectAgent(daemon, token, era) };
  };

  beforeAll(async () => {
    daemon = await startDaemon(undefined, { args: ['--wake', 'in-session'] });
    coordinator = await connectAgent(daemon, await register(daemon, 'coordinator'), 'modern');
  });

  afterAll(async () => {
    await coordinator.close();
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of eras) {
    it(`answers a held news request with the counts when news arrives, marking nothing, in the ${era} protocol era`, async () => {
      const name = `${era}-held`;
      const { client } = await builderOf(name, era);
      const request = askNews(client);
      const heldBeforeSend = await isHeld(request);

      const note = await send(coordinator, name, 'Build the parser.');

      expect([heldBeforeSend, successOf(await request)]).toEqual([
        true,
        { news: { unread: 1, other: 0 }, replaced: false },
      ]);
      expect(successOf(await client.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: note.id, state: 'unread' }],
      });
      await client.close();
    });
  }

  it('answers the next request at once with news that arrived while none was open, and holds after it, so an ignored pointer is not repeated', async () => {
    const name = 'between-requests';
    const { client } = await builderOf(name, 'modern');
    const first = askNews(client);
    await send(coordinator, name, 'First.');
    await first;

    await send(coordinator, name, 'Second, mid-turn.');
    const answered = successOf(await askNews(client));
    const next = askNews(client);

    expect([answered, await isHeld(next)]).toEqual([
      { news: { unread: 2, other: 0 }, replaced: false },
      true,
    ]);
    await client.close();
  });

  it('ends an older request of the same agent as replaced when a newer one opens', async () => {
    const name = 'replaced';
    const { client } = await builderOf(name, 'modern');
    const older = askNews(client);
    await Bun.sleep(300);

    const newer = askNews(client);
    await send(coordinator, name, 'Build the parser.');

    expect([successOf(await older), successOf(await newer)]).toEqual([
      { news: null, replaced: true },
      { news: { unread: 1, other: 0 }, replaced: false },
    ]);
    await client.close();
  });

  for (const era of eras) {
    it(`keeps the news of a request whose client is gone for the next request, in the ${era} protocol era`, async () => {
      const name = `${era}-gone`;
      const { token, client: leaving } = await builderOf(name, era);
      const request = askNews(leaving).catch(() => 'disconnected');
      await Bun.sleep(300);

      await leaving.close();
      await request;
      await Bun.sleep(300);
      await send(coordinator, name, 'After the disconnect.');
      const returning = await connectAgent(daemon, token, era);

      expect(successOf(await askNews(returning))).toEqual({
        news: { unread: 1, other: 0 },
        replaced: false,
      });
      await returning.close();
    });
  }

  for (const era of eras) {
    it(`refuses a rotated token with token_invalid, clears its mark, and counts the earlier news for the new one at its next news, in the ${era} protocol era`, async () => {
      const name = `${era}-rotated`;
      const { client: old } = await builderOf(name, era);
      const first = askNews(old);
      await send(coordinator, name, 'First.');
      await first;
      await send(coordinator, name, 'Second, mid-turn.');
      const rotated = (
        await runRipple(['agent', 'rotate', name], operatorEnvironment(daemon))
      ).stdout.trim();

      const refusal = await askNews(old).catch((error: Error) => error.message);
      const renewed = await connectAgent(daemon, rotated, era);
      const held = askNews(renewed);
      await send(coordinator, name, 'Third, after the rotation.');

      expect(refusal).toContain('token_invalid');
      expect(successOf(await held)).toEqual({
        news: { unread: 3, other: 0 },
        replaced: false,
      });
      await Promise.all([old.close(), renewed.close()]);
    });
  }

  // Bun's idle timeout would cut a request after 10 seconds (ADR 0003).
  it('holds a request past 10 seconds, in both protocol eras', async () => {
    const sessions = await Promise.all(
      eras.map(async (era) => ({ era, ...(await builderOf(`${era}-long`, era)) })),
    );
    const requests = sessions.map(({ client }) => askNews(client));
    await Bun.sleep(11_000);

    for (const { era } of sessions) {
      await send(coordinator, `${era}-long`, 'After eleven seconds.');
    }

    expect((await Promise.all(requests)).map(successOf)).toEqual([
      { news: { unread: 1, other: 0 }, replaced: false },
      { news: { unread: 1, other: 0 }, replaced: false },
    ]);
    await Promise.all(sessions.map(({ client }) => client.close()));
  }, 20_000);

  for (const era of eras) {
    it(`advertises news with no argument, its result and its hints, in the ${era} protocol era`, async () => {
      const { client } = await builderOf(`${era}-listed`, era);

      const { tools } = await client.listTools();

      expect(tools.find((tool) => tool.name === 'news')).toMatchObject({
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: { type: 'object', required: ['news', 'replaced'] },
        annotations: { readOnlyHint: true, openWorldHint: false },
      });
      await client.close();
    });
  }
});

describe('A news request where no wake path serves it', () => {
  let daemon: RunningDaemon;

  beforeAll(async () => {
    daemon = await startDaemon(undefined, { args: ['--wake', 'herdr'] });
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of eras) {
    it(`is refused with wake_not_bound, changing nothing, in the ${era} protocol era`, async () => {
      const name = `${era}-unserved`;
      const client = await connectAgent(daemon, await register(daemon, name), era);
      const sender = await connectAgent(daemon, await register(daemon, `${era}-sender`), era);
      const note = await send(sender, name, 'Build the parser.');

      const refusal = refusalOf(await askNews(client));

      expect(refusal).toEqual({
        code: 'wake_not_bound',
        message:
          'No wake path of this daemon serves news requests. Its operator adds "in-session" to the wake list.',
      });
      expect(successOf(await client.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: note.id, state: 'unread' }],
      });
      await Promise.all([client.close(), sender.close()]);
    });
  }
});

describe('Stopping the daemon while news requests are held', () => {
  it('ends every request with no count, in both protocol eras, and exits 0', async () => {
    const daemon = await startDaemon(undefined, { args: ['--wake', 'in-session'] });
    const sessions = await Promise.all(
      eras.map(async (era) => connectAgent(daemon, await register(daemon, `${era}-stopped`), era)),
    );
    const requests = sessions.map(askNews);
    await Bun.sleep(300);

    const exitCode = await daemon.stop();

    expect([(await Promise.all(requests)).map(successOf), exitCode]).toEqual([
      [
        { news: null, replaced: false },
        { news: null, replaced: false },
      ],
      0,
    ]);
    await removeDataDirectory(daemon.dataDirectory);
  });
});
