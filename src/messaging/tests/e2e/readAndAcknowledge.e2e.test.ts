import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  connectAgent,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '../../../shared/tests/e2e/daemonProcess';
import { refusalOf, successOf, textOf } from './toolCalls';

describe('Reading and acknowledging messages', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const connectPair = async (era: ProtocolEra, sender: string, recipient: string) => {
    const sending = await connectAgent(daemon, await register(sender), era);
    const receiving = await connectAgent(daemon, await register(recipient), era);
    return { sending, receiving };
  };
  const send = async (client: Client, to: string, body: string) =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind: 'note', body } }));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`reads the oldest unread messages with their bodies, which stay open but read, in the ${era} protocol era`, async () => {
      const [sender, recipient] = [`${era}-reading-from`, `${era}-reading-to`];
      const { sending, receiving } = await connectPair(era, sender, recipient);
      const first = await send(sending, recipient, 'Build the parser.\nTests first.');
      const second = await send(sending, recipient, 'Then the lexer.');

      const read = successOf(await receiving.callTool({ name: 'read', arguments: {} }));
      const inbox = successOf(await receiving.callTool({ name: 'inbox', arguments: {} }));

      expect(read).toEqual({
        messages: [
          {
            id: first.id,
            kind: 'note',
            from: sender,
            to: recipient,
            conversation: first.id,
            sent_at: first.sent_at,
            state: 'read',
            body: 'Build the parser.\nTests first.',
          },
          {
            id: second.id,
            kind: 'note',
            from: sender,
            to: recipient,
            conversation: second.id,
            sent_at: second.sent_at,
            state: 'read',
            body: 'Then the lexer.',
          },
        ],
        unread_left: 0,
      });
      expect(inbox).toMatchObject({ messages: [{ state: 'read' }, { state: 'read' }], open: 2 });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  it('reads the messages named in the order given, leaving those it sent unchanged', async () => {
    const { sending, receiving } = await connectPair('modern', 'named-from', 'named-to');
    const received = await send(sending, 'named-to', 'Build it.');
    const sent = await send(receiving, 'named-from', 'Which parser?');

    const read = successOf(
      await receiving.callTool({ name: 'read', arguments: { ids: [sent.id, received.id] } }),
    );

    expect(read).toEqual({
      messages: [
        expect.objectContaining({ id: sent.id, from: 'named-to', state: 'unread' }),
        expect.objectContaining({ id: received.id, from: 'named-from', state: 'read' }),
      ],
      unread_left: 0,
    });
    expect(successOf(await sending.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
      messages: [{ id: sent.id, state: 'unread' }],
    });
    await Promise.all([sending.close(), receiving.close()]);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`keeps a read of ten 20,000-character messages within 50,000 characters, returning at least one, in the ${era} protocol era`, async () => {
      const [sender, recipient] = [`${era}-long-from`, `${era}-long-to`];
      const { sending, receiving } = await connectPair(era, sender, recipient);
      const sent = [];
      for (let count = 0; count < 10; count += 1) {
        sent.push(await send(sending, recipient, 'x'.repeat(20_000)));
      }

      const [unread, named] = [
        await receiving.callTool({ name: 'read', arguments: {} }),
        await receiving.callTool({ name: 'read', arguments: { ids: sent.map(({ id }) => id) } }),
      ];

      const [unreadText, namedText] = [textOf(unread), textOf(named)];
      const [batch, namedBatch] = [successOf(unread), successOf(named)];
      expect(unreadText.length).toBeLessThanOrEqual(50_000);
      expect(namedText.length).toBeLessThanOrEqual(50_000);
      expect(batch).toMatchObject({ messages: [{}, {}], unread_left: 8 });
      expect(namedBatch).toMatchObject({
        messages: [{ id: sent[0]?.id }, { id: sent[1]?.id }],
        not_returned: sent.slice(2).map(({ id }) => id),
      });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`acknowledges messages, which leave the inbox, and acknowledges them again, in the ${era} protocol era`, async () => {
      const [sender, recipient] = [`${era}-handled-from`, `${era}-handled-to`];
      const { sending, receiving } = await connectPair(era, sender, recipient);
      const read = await send(sending, recipient, 'Read first.');
      const unread = await send(sending, recipient, 'Never read.');
      await receiving.callTool({ name: 'read', arguments: { ids: [read.id] } });
      const ids = [read.id, unread.id];

      const first = successOf(
        await receiving.callTool({ name: 'acknowledge', arguments: { ids } }),
      );
      const again = successOf(
        await receiving.callTool({ name: 'acknowledge', arguments: { ids } }),
      );

      expect(first).toEqual({ acknowledged: ids });
      expect(again).toEqual({ acknowledged: ids });
      expect(successOf(await receiving.callTool({ name: 'inbox', arguments: {} }))).toEqual({
        messages: [],
        open: 0,
      });
      expect(
        successOf(await receiving.callTool({ name: 'read', arguments: { ids } })),
      ).toMatchObject({ messages: [{ state: 'acknowledged' }, { state: 'acknowledged' }] });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses each read and acknowledge it cannot serve with its code, changing nothing, in the ${era} protocol era`, async () => {
      const [sender, recipient, stranger] = [`${era}-ack-from`, `${era}-ack-to`, `${era}-stranger`];
      const { sending, receiving } = await connectPair(era, sender, recipient);
      await register(stranger);
      const mine = await send(sending, recipient, 'Build it.');
      const others = await send(sending, stranger, 'Not for you.');
      const sentByMe = await send(receiving, sender, 'Which parser?');
      const unknown = 'msg_0000000000000000000z';
      const calls = [
        { name: 'read', arguments: { ids: [mine.id, others.id] } },
        { name: 'read', arguments: { ids: ['first'] } },
        { name: 'read', arguments: { ids: mine.id } },
        { name: 'read', arguments: { id: [mine.id] } },
        { name: 'acknowledge', arguments: {} },
        { name: 'acknowledge', arguments: { ids: [] } },
        { name: 'acknowledge', arguments: { ids: [mine.id, unknown] } },
        { name: 'acknowledge', arguments: { ids: [mine.id, sentByMe.id] } },
      ];

      const refusals = [];
      for (const call of calls) {
        refusals.push(refusalOf(await receiving.callTool(call)));
      }

      expect(refusals).toEqual([
        {
          code: 'message_unknown',
          message: `${others.id} is not a message you sent or received.`,
          id: others.id,
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'ids' }),
        { code: 'invalid_argument', message: 'ids must be an array of strings.', argument: 'ids' },
        {
          code: 'invalid_argument',
          message: 'Unknown argument "id". This tool takes ids.',
          argument: 'id',
        },
        { code: 'invalid_argument', message: 'ids is required.', argument: 'ids' },
        {
          code: 'invalid_argument',
          message: 'ids must hold 1 to 100 message ids.',
          argument: 'ids',
        },
        {
          code: 'message_unknown',
          message: `${unknown} is not a message you sent or received.`,
          id: unknown,
        },
        {
          code: 'not_recipient',
          message: `You sent ${sentByMe.id}: only its recipient can reply to it or acknowledge it. Send a new message instead.`,
          id: sentByMe.id,
        },
      ]);
      const inboxes = [
        successOf(await receiving.callTool({ name: 'inbox', arguments: {} })),
        successOf(await sending.callTool({ name: 'inbox', arguments: {} })),
      ];
      expect(inboxes).toMatchObject([
        { messages: [{ id: mine.id, state: 'unread' }], open: 1 },
        { messages: [{ id: sentByMe.id, state: 'unread' }], open: 1 },
      ]);
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`advertises read and acknowledge with their arguments and hints, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-advertised`), era);
      const ids = {
        type: 'array',
        items: { type: 'string', pattern: '^msg_[0-9a-hjkmnp-tv-z]{20}$' },
      };

      const { tools } = await client.listTools();

      expect(tools.find((tool) => tool.name === 'read')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: { ids: { ...ids, minItems: 1, maxItems: 10, uniqueItems: true } },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      });
      expect(tools.find((tool) => tool.name === 'acknowledge')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: { ids: { ...ids, minItems: 1, maxItems: 100, uniqueItems: true } },
          required: ['ids'],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      });
      await client.close();
    });
  }
});
