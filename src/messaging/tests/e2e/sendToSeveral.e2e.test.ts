import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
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
import { messageIdFormat, refusalOf, successOf, timestampFormat } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// A send that names several agents stores one ordinary message for each (ADR 0026). The client
// checks every structured result against the tool's output schema, so both forms of the result
// pass it here.
describe('Sending one message to several agents', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const register = async (name: string) => (await ripple('agent', 'add', name)).stdout.trim();
  const connectCrew = async (era: ProtocolEra, lead: string, workers: string[]) => {
    const leading = await connectAgent(daemon, await register(lead), era);
    const working: Client[] = [];
    for (const worker of workers) {
      working.push(await connectAgent(daemon, await register(worker), era));
    }
    return { leading, working };
  };
  const closeAll = (clients: Client[]) => Promise.all(clients.map((client) => client.close()));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`gives each agent named its own message and conversation, in the ${era} protocol era`, async () => {
      const coordinator = `${era}-fanning`;
      const builders = [1, 2, 3].map((number) => `${era}-builder-${number}`);
      const { leading, working } = await connectCrew(era, coordinator, builders);
      const [first, second, third] = working;
      if (first === undefined || second === undefined || third === undefined) {
        throw new Error('Three builders are connected.');
      }

      const sent = successOf(
        await leading.callTool({
          name: 'send',
          arguments: { to: builders, kind: 'note', body: 'Rebase on main before you push.' },
        }),
      );
      const receipts = sent.receipts as Record<string, string>[];
      const [toFirst, toSecond] = receipts;
      const inboxesAtFirst = [];
      for (const builder of working) {
        inboxesAtFirst.push(successOf(await builder.callTool({ name: 'inbox', arguments: {} })));
      }
      await first.callTool({ name: 'read', arguments: {} });
      await second.callTool({ name: 'acknowledge', arguments: { ids: [toSecond?.id] } });
      const reply = successOf(
        await first.callTool({
          name: 'reply',
          arguments: { message: toFirst?.id, kind: 'result', body: 'Rebased: branch is green.' },
        }),
      );
      const inboxes = [];
      for (const builder of working) {
        inboxes.push(successOf(await builder.callTool({ name: 'inbox', arguments: {} })));
      }
      const conversations = successOf(
        await leading.callTool({ name: 'conversations', arguments: {} }),
      );

      expect(sent).toEqual({
        receipts: builders.map((builder) => ({
          id: expect.stringMatching(messageIdFormat),
          conversation: expect.stringMatching(messageIdFormat),
          to: builder,
          sent_at: expect.stringMatching(timestampFormat),
          replay: false,
        })),
      });
      expect(new Set(receipts.map((receipt) => receipt.id)).size).toBe(3);
      expect(receipts.every((receipt) => receipt.conversation === receipt.id)).toBe(true);
      expect(inboxesAtFirst).toEqual(
        builders.map((builder, position) => ({
          messages: [
            {
              id: receipts[position]?.id,
              kind: 'note',
              from: coordinator,
              to: builder,
              conversation: receipts[position]?.id,
              sent_at: receipts[position]?.sent_at,
              state: 'unread',
            },
          ],
          open: 1,
        })),
      );
      expect(inboxes).toEqual([
        { messages: [], open: 0 },
        { messages: [], open: 0 },
        {
          messages: [
            expect.objectContaining({ id: receipts[2]?.id, from: coordinator, state: 'unread' }),
          ],
          open: 1,
        },
      ]);
      expect(reply).toMatchObject({ conversation: toFirst?.id, to: coordinator });
      // The latest message first: builder-1's reply, then builder-3's note, committed after
      // builder-2's.
      expect(conversations).toEqual({
        conversations: [0, 2, 1].map((position) =>
          expect.objectContaining({
            conversation: receipts[position]?.id,
            with: builders[position],
            count: position === 0 ? 2 : 1,
            has_result: position === 0,
          }),
        ),
      });
      await closeAll([leading, ...working]);
    });
  }

  it('asks several agents one question, which each owes an answer to on its own', async () => {
    const builders = ['asked-builder-1', 'asked-builder-2'];
    const { leading, working } = await connectCrew('modern', 'asking-lead', builders);
    const [first] = working;
    const sent = successOf(
      await leading.callTool({
        name: 'send',
        arguments: { to: builders, kind: 'question', body: 'Which parser did you pick?' },
      }),
    );
    const [toFirst, toSecond] = sent.receipts as Record<string, string>[];

    const before = successOf(await leading.callTool({ name: 'questions', arguments: {} }));
    await first?.callTool({
      name: 'reply',
      arguments: { message: toFirst?.id, kind: 'answer', body: 'The fast one.' },
    });
    const after = successOf(await leading.callTool({ name: 'questions', arguments: {} }));

    expect(before).toMatchObject({
      owed: [],
      asked: [
        { id: toFirst?.id, to: 'asked-builder-1', question: { state: 'pending' } },
        { id: toSecond?.id, to: 'asked-builder-2', question: { state: 'pending' } },
      ],
    });
    expect(after).toMatchObject({
      asked: [{ id: toSecond?.id, to: 'asked-builder-2', question: { state: 'pending' } }],
    });
    expect((after.asked as unknown[]).length).toBe(1);
    await closeAll([leading, ...working]);
  });

  it('replays a retried send after one of its agents was removed, and refuses a new send to that agent, storing nothing', async () => {
    const builders = ['retried-builder-1', 'retried-builder-2', 'retried-leaving'];
    const { leading, working } = await connectCrew('modern', 'retrying-lead', builders);
    const handover = {
      to: builders,
      kind: 'note',
      body: 'Take the next ticket.',
      idempotency_key: 'handover-1',
    };
    const sent = successOf(await leading.callTool({ name: 'send', arguments: handover }));
    await ripple('agent', 'remove', 'retried-leaving');

    const retried = successOf(await leading.callTool({ name: 'send', arguments: handover }));
    const refused = refusalOf(
      await leading.callTool({
        name: 'send',
        arguments: { to: builders, kind: 'note', body: 'Stand down.' },
      }),
    );
    const inboxes = [];
    for (const builder of working.slice(0, 2)) {
      inboxes.push(successOf(await builder.callTool({ name: 'inbox', arguments: {} })));
    }

    expect(retried).toEqual({
      receipts: (sent.receipts as Record<string, unknown>[]).map((receipt) => ({
        ...receipt,
        replay: true,
      })),
    });
    expect(refused).toEqual({
      code: 'recipient_removed',
      message: 'retried-leaving was removed and will never read a message.',
    });
    expect(inboxes).toEqual(
      (sent.receipts as Record<string, unknown>[]).slice(0, 2).map((receipt) => ({
        messages: [expect.objectContaining({ id: receipt.id, state: 'unread' })],
        open: 1,
      })),
    );
    await closeAll([leading, ...working]);
  });
});
