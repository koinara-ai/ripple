import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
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

describe('Replying and following conversations', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const connectPair = async (era: ProtocolEra, sender: string, recipient: string) => {
    const sending = await connectAgent(daemon, await register(sender), era);
    const receiving = await connectAgent(daemon, await register(recipient), era);
    return { sending, receiving };
  };
  const send = async (client: Client, to: string, kind = 'note') =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind, body: `A ${kind}.` } }));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`replies to a message received, back to its sender in its conversation, acknowledging it, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-replied-to`, `${era}-replying`];
      const { sending, receiving } = await connectPair(era, coordinator, builder);
      const handover = await send(sending, builder);

      const receipt = successOf(
        await receiving.callTool({
          name: 'reply',
          arguments: { message: handover.id, kind: 'question', body: 'Which parser?' },
        }),
      );
      const [replierInbox, senderInbox] = [
        successOf(await receiving.callTool({ name: 'inbox', arguments: {} })),
        successOf(await sending.callTool({ name: 'inbox', arguments: {} })),
      ];

      expect(receipt).toEqual({
        id: expect.stringMatching(messageIdFormat),
        conversation: handover.id,
        to: coordinator,
        sent_at: expect.stringMatching(timestampFormat),
        replay: false,
      });
      expect(replierInbox).toEqual({ messages: [], open: 0 });
      expect(senderInbox).toEqual({
        messages: [
          {
            id: receipt.id,
            kind: 'question',
            from: builder,
            to: coordinator,
            conversation: handover.id,
            reply_to: handover.id,
            sent_at: receipt.sent_at,
            state: 'unread',
            question: { state: 'pending' },
          },
        ],
        open: 1,
      });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  it('replies to a message sent, on to its recipient in its conversation, leaving it open', async () => {
    const [coordinator, builder] = ['adding-sender', 'added-to'];
    const { sending, receiving } = await connectPair('modern', coordinator, builder);
    const handover = await send(sending, builder);

    const receipt = successOf(
      await sending.callTool({
        name: 'reply',
        arguments: { message: handover.id, kind: 'note', body: 'One more thing.' },
      }),
    );
    const inbox = successOf(await receiving.callTool({ name: 'inbox', arguments: {} }));

    expect(receipt).toMatchObject({ conversation: handover.id, to: builder, replay: false });
    expect(inbox).toMatchObject({
      messages: [
        { id: handover.id, state: 'unread' },
        { id: receipt.id, from: coordinator, conversation: handover.id, reply_to: handover.id },
      ],
      open: 2,
    });
    await Promise.all([sending.close(), receiving.close()]);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses each reply it cannot serve with its code, changing nothing, in the ${era} protocol era`, async () => {
      const [coordinator, builder, retired, other] = [
        `${era}-refusing`,
        `${era}-refused`,
        `${era}-retired`,
        `${era}-other`,
      ];
      const { sending, receiving } = await connectPair(era, coordinator, builder);
      const leaving = await connectAgent(daemon, await register(retired), era);
      await register(other);
      const handover = await send(sending, builder);
      const fromRetired = await send(leaving, builder);
      const elsewhere = await send(sending, other);
      const own = await send(receiving, coordinator);
      await leaving.close();
      await runRipple(['agent', 'remove', retired], operatorEnvironment(daemon));
      const reply = { message: handover.id, kind: 'note', body: 'On it.' };
      const calls = [
        { ...reply, message: elsewhere.id },
        { ...reply, kind: 'answer', message: own.id },
        { ...reply, kind: 'answer' },
        { ...reply, message: fromRetired.id },
        { ...reply, kind: 'task' },
        { ...reply, body: 'y'.repeat(20_001) },
        { ...reply, message: 'first' },
        { kind: 'note', body: 'On it.' },
        { ...reply, to: coordinator },
      ];

      const refusals = [];
      for (const call of calls) {
        refusals.push(refusalOf(await receiving.callTool({ name: 'reply', arguments: call })));
      }

      expect(refusals).toEqual([
        {
          code: 'message_unknown',
          message: `${elsewhere.id} is not a message you sent or received.`,
          id: elsewhere.id,
        },
        {
          code: 'not_recipient',
          message: `You sent ${own.id}: only its recipient can answer it. Reply with another kind (note, question or result).`,
          id: own.id,
        },
        {
          code: 'not_a_question',
          message: `${handover.id} is a note, not a question: only a question takes an answer. Reply with another kind (note, question or result), or acknowledge it if it needs no response.`,
          id: handover.id,
        },
        {
          code: 'recipient_removed',
          message: `${retired} was removed and will never read a message.`,
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'kind' }),
        expect.objectContaining({ code: 'body_too_long', limit: 20_000 }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'message' }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'message' }),
        {
          code: 'invalid_argument',
          message: 'Unknown argument "to". This tool takes message, kind, body, idempotency_key.',
          argument: 'to',
        },
      ]);
      const inboxes = [
        successOf(await receiving.callTool({ name: 'inbox', arguments: {} })),
        successOf(await sending.callTool({ name: 'inbox', arguments: {} })),
        (await callOperatorApi(daemon, 'GET', `/operator/agents/${retired}/inbox`)).body,
      ];
      expect(inboxes).toMatchObject([
        {
          messages: [
            { id: handover.id, state: 'unread' },
            { id: fromRetired.id, state: 'unread' },
          ],
          open: 2,
        },
        { messages: [{ id: own.id }], open: 1 },
        { messages: [], open: 0 },
      ]);
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`lists conversations by latest activity, and the summaries of one conversation, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-listing`, `${era}-listed`];
      const { sending, receiving } = await connectPair(era, coordinator, builder);
      const handover = await send(sending, builder);
      const later = await send(sending, builder);
      const result = successOf(
        await receiving.callTool({
          name: 'reply',
          arguments: { message: handover.id, kind: 'result', body: 'Parser done.' },
        }),
      );

      const listed = successOf(await sending.callTool({ name: 'conversations', arguments: {} }));
      const one = successOf(
        await sending.callTool({ name: 'conversations', arguments: { conversation: result.id } }),
      );

      expect(listed).toEqual({
        conversations: [
          {
            conversation: handover.id,
            with: builder,
            first: { id: handover.id, from: coordinator, kind: 'note', sent_at: handover.sent_at },
            latest: { id: result.id, from: builder, kind: 'result', sent_at: result.sent_at },
            count: 2,
            open: 1,
            has_result: true,
          },
          {
            conversation: later.id,
            with: builder,
            first: { id: later.id, from: coordinator, kind: 'note', sent_at: later.sent_at },
            latest: { id: later.id, from: coordinator, kind: 'note', sent_at: later.sent_at },
            count: 1,
            open: 0,
            has_result: false,
          },
        ],
      });
      expect(one).toEqual({
        conversation: handover.id,
        with: builder,
        messages: [
          {
            id: handover.id,
            kind: 'note',
            from: coordinator,
            to: builder,
            conversation: handover.id,
            sent_at: handover.sent_at,
            state: 'acknowledged',
          },
          {
            id: result.id,
            kind: 'result',
            from: builder,
            to: coordinator,
            conversation: handover.id,
            reply_to: handover.id,
            sent_at: result.sent_at,
            state: 'unread',
          },
        ],
      });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses a conversation or a cursor it cannot serve, with its code, in the ${era} protocol era`, async () => {
      const [coordinator, builder, other] = [`${era}-asking`, `${era}-asked`, `${era}-outsider`];
      const { sending, receiving } = await connectPair(era, coordinator, builder);
      await register(other);
      const handover = await send(sending, builder);
      const elsewhere = await send(sending, other);
      const calls = [
        { conversation: elsewhere.id },
        { conversation: 'first' },
        { cursor: elsewhere.id },
        { conversation: handover.id, cursor: 'page-2' },
        { thread: handover.id },
      ];

      const refusals = [];
      for (const call of calls) {
        refusals.push(
          refusalOf(await receiving.callTool({ name: 'conversations', arguments: call })),
        );
      }

      expect(refusals).toEqual([
        {
          code: 'message_unknown',
          message: `${elsewhere.id} is not a message you sent or received.`,
          id: elsewhere.id,
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'conversation' }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }),
        {
          code: 'invalid_argument',
          message: 'Unknown argument "thread". This tool takes conversation, cursor.',
          argument: 'thread',
        },
      ]);
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`advertises reply and conversations with their arguments and hints, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-advertised`), era);
      const messageId = { type: 'string', pattern: '^msg_[0-9a-hjkmnp-tv-z]{20}$' };

      const { tools } = await client.listTools();

      expect(tools.find((tool) => tool.name === 'reply')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: {
            message: messageId,
            kind: { type: 'string', enum: ['note', 'question', 'answer', 'result'] },
            body: { type: 'string', minLength: 1 },
            idempotency_key: { type: 'string', pattern: '^[A-Za-z0-9._:-]{1,128}$' },
          },
          required: ['message', 'kind', 'body'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      });
      expect(tools.find((tool) => tool.name === 'conversations')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: { conversation: messageId, cursor: messageId },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      });
      await client.close();
    });
  }

  it('pages conversations 50 at a time, following next_cursor', async () => {
    const { sending, receiving } = await connectPair('modern', 'paging-from', 'paging-to');
    const sent = [];
    for (let count = 0; count < 51; count += 1) {
      sent.push(await send(sending, 'paging-to'));
    }
    const newestFirst = sent.map(({ id }) => id).reverse();

    const firstPage = successOf(await sending.callTool({ name: 'conversations', arguments: {} }));
    const nextPage = successOf(
      await sending.callTool({
        name: 'conversations',
        arguments: { cursor: firstPage.next_cursor },
      }),
    );

    const conversationsOf = (page: Record<string, unknown>) =>
      Array.from(Object(page).conversations, (entry) => Object(entry).conversation);
    expect(conversationsOf(firstPage)).toEqual(newestFirst.slice(0, 50));
    expect(firstPage.next_cursor).toBe(newestFirst[49]);
    expect(conversationsOf(nextPage)).toEqual(newestFirst.slice(50));
    expect(nextPage).not.toHaveProperty('next_cursor');
    await Promise.all([sending.close(), receiving.close()]);
  });
});
