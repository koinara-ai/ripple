import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  createDataDirectory,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '../../../shared/tests/e2e/daemonProcess';

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

const messageIdFormat = /^msg_[0-9a-hjkmnp-tv-z]{20}$/;
const timestampFormat = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const textOf = (result: ToolResult): string => {
  const [block] = result.content;
  return block?.type === 'text' ? block.text : '';
};

// A success carries its structured content, and the same JSON as its one text block (ADR 0017).
const successOf = (result: ToolResult): Record<string, unknown> => {
  const text = JSON.stringify(result.structuredContent);
  expect(result.isError).toBeFalsy();
  expect(textOf(result)).toBe(text);
  return JSON.parse(text);
};

// A refusal carries no structured content and one text block, {"error":{...}} (ADR 0017).
const refusalOf = (result: ToolResult): Record<string, unknown> => {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  return JSON.parse(textOf(result)).error;
};

describe('Sending messages and listing inboxes', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`sends a note that the recipient finds in its inbox without its body, in the ${era} protocol era`, async () => {
      const [sender, recipient] = [`${era}-note-from`, `${era}-note-to`];
      const sending = await connectAgent(daemon, await register(sender), era);
      const receiving = await connectAgent(daemon, await register(recipient), era);

      const receipt = successOf(
        await sending.callTool({
          name: 'send',
          arguments: { to: recipient, kind: 'note', body: 'Build the parser.\nTests first.' },
        }),
      );
      const inbox = successOf(await receiving.callTool({ name: 'inbox', arguments: {} }));

      expect(receipt).toEqual({
        id: expect.stringMatching(messageIdFormat),
        conversation: receipt.id,
        to: recipient,
        sent_at: expect.stringMatching(timestampFormat),
        replay: false,
      });
      expect(inbox).toEqual({
        messages: [
          {
            id: receipt.id,
            kind: 'note',
            from: sender,
            to: recipient,
            conversation: receipt.id,
            sent_at: receipt.sent_at,
            state: 'unread',
          },
        ],
        open: 1,
      });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`advertises send and inbox with their arguments and hints, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-listing`), era);

      const { tools } = await client.listTools();

      const send = tools.find((tool) => tool.name === 'send');
      const inbox = tools.find((tool) => tool.name === 'inbox');
      expect(send).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: {
            to: { type: 'string' },
            kind: { type: 'string', enum: ['note', 'question', 'result'] },
            body: { type: 'string', minLength: 1, maxLength: 20000 },
            idempotency_key: { type: 'string', pattern: '^[A-Za-z0-9._:-]{1,128}$' },
          },
          required: ['to', 'kind', 'body'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      });
      expect(inbox).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: { cursor: { type: 'string', pattern: '^msg_[0-9a-hjkmnp-tv-z]{20}$' } },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      });
      await client.close();
    });
  }

  it('shows a question pending in the inbox, and a result as sent', async () => {
    const [sender, recipient] = ['asking-builder', 'asked-coordinator'];
    const sending = await connectAgent(daemon, await register(sender), 'modern');
    const receiving = await connectAgent(daemon, await register(recipient), 'modern');

    const receipts = [
      successOf(
        await sending.callTool({
          name: 'send',
          arguments: {
            to: recipient,
            kind: 'question',
            body: 'Which parser?',
            idempotency_key: 'q-1',
          },
        }),
      ),
      successOf(
        await sending.callTool({
          name: 'send',
          arguments: { to: recipient, kind: 'result', body: 'Parser done: branch feat/parser.' },
        }),
      ),
    ];
    const inbox = successOf(await receiving.callTool({ name: 'inbox', arguments: {} }));

    const text = JSON.stringify(inbox);
    expect(text).not.toContain('Which parser?');
    expect(inbox).toMatchObject({
      messages: [
        { id: receipts[0]?.id, kind: 'question', question: { state: 'pending' } },
        { id: receipts[1]?.id, kind: 'result' },
      ],
      open: 2,
    });
    await Promise.all([sending.close(), receiving.close()]);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses each send and inbox call it cannot serve with its code, changing nothing, in the ${era} protocol era`, async () => {
      const [sender, recipient, retired] = [`${era}-refused`, `${era}-untouched`, `${era}-retired`];
      const client = await connectAgent(daemon, await register(sender), era);
      const receiving = await connectAgent(daemon, await register(recipient), era);
      await register(retired);
      await runRipple(['agent', 'remove', retired], operatorEnvironment(daemon));
      const note = { to: recipient, kind: 'note', body: 'Build it.' };
      const calls = [
        { name: 'send', arguments: { ...note, kind: 'answer' } },
        { name: 'send', arguments: { ...note, key: 'k-1' } },
        { name: 'send', arguments: { ...note, body: 'y'.repeat(20_001) } },
        { name: 'send', arguments: { ...note, to: `${recipient}@laptop` } },
        { name: 'send', arguments: { ...note, to: 'nobody' } },
        { name: 'send', arguments: { ...note, to: retired } },
        { name: 'send', arguments: { ...note, to: sender } },
        { name: 'inbox', arguments: { cursor: 'page-2' } },
        { name: 'inbox', arguments: { page: 2 } },
      ];

      const refusals = [];
      for (const call of calls) {
        refusals.push(refusalOf(await client.callTool(call)));
      }

      expect(refusals).toEqual([
        expect.objectContaining({ code: 'invalid_argument', argument: 'kind' }),
        {
          code: 'invalid_argument',
          message: 'Unknown argument "key". This tool takes to, kind, body, idempotency_key.',
          argument: 'key',
        },
        {
          code: 'body_too_long',
          message:
            'The body has 20001 characters, more than the limit of 20000. Put long evidence in a file or branch and send its path, or split the message.',
          limit: 20_000,
        },
        {
          code: 'address_unsupported',
          message:
            'Ripple does not support addresses with "@" yet. Send to an agent name: agents lists them.',
        },
        {
          code: 'recipient_unknown',
          message: 'No agent is named "nobody". Call agents for the names you can send to.',
        },
        {
          code: 'recipient_removed',
          message: `${retired} was removed and will never read a message.`,
        },
        {
          code: 'recipient_self',
          message: `You are ${sender}: you cannot send a message to yourself.`,
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }),
        {
          code: 'invalid_argument',
          message: 'Unknown argument "page". This tool takes cursor.',
          argument: 'page',
        },
      ]);
      const inboxes = [
        successOf(await receiving.callTool({ name: 'inbox', arguments: {} })),
        successOf(await client.callTool({ name: 'inbox', arguments: {} })),
        (await callOperatorApi(daemon, 'GET', `/operator/agents/${retired}/inbox`)).body,
      ];
      expect(inboxes).toEqual([
        { messages: [], open: 0 },
        { messages: [], open: 0 },
        { agent: retired, messages: [], open: 0 },
      ]);
      await Promise.all([client.close(), receiving.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`replays a send repeated with its key, and refuses the key for other content, in the ${era} protocol era`, async () => {
      const [sender, recipient] = [`${era}-retrying`, `${era}-retried`];
      const sending = await connectAgent(daemon, await register(sender), era);
      const receiving = await connectAgent(daemon, await register(recipient), era);
      const keyed = { to: recipient, kind: 'result', body: 'Done.', idempotency_key: 'result-1' };
      const first = successOf(await sending.callTool({ name: 'send', arguments: keyed }));

      const again = successOf(await sending.callTool({ name: 'send', arguments: keyed }));
      const conflict = refusalOf(
        await sending.callTool({ name: 'send', arguments: { ...keyed, body: 'Done, again.' } }),
      );

      expect(again).toEqual({ ...first, replay: true });
      expect(conflict).toEqual({
        code: 'idempotency_key_conflict',
        message: `You already sent ${first.id} with the idempotency key "result-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
        existing: first.id,
      });
      expect(successOf(await receiving.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        open: 1,
      });
      await Promise.all([sending.close(), receiving.close()]);
    });
  }
});

describe('Messages across a daemon restart', () => {
  it('stay open in the inbox with their kinds and states after the daemon stops and starts again', async () => {
    const directory = await createDataDirectory();
    const first = await startDaemon(directory);
    const register = async (name: string) =>
      (await runRipple(['agent', 'add', name], operatorEnvironment(first))).stdout.trim();
    const senderToken = await register('coordinator');
    const recipientToken = await register('builder-1');
    const sending = await connectAgent(first, senderToken, 'modern');
    const receipts = [
      successOf(
        await sending.callTool({
          name: 'send',
          arguments: { to: 'builder-1', kind: 'note', body: 'Kept.' },
        }),
      ),
      successOf(
        await sending.callTool({
          name: 'send',
          arguments: { to: 'builder-1', kind: 'question', body: 'Still pending?' },
        }),
      ),
    ];
    await sending.close();
    await first.stop();

    const second = await startDaemon(directory);
    const receiving = await connectAgent(second, recipientToken, 'legacy');
    const inbox = successOf(await receiving.callTool({ name: 'inbox', arguments: {} }));

    expect(inbox).toEqual({
      messages: [
        {
          id: receipts[0]?.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: receipts[0]?.id,
          sent_at: receipts[0]?.sent_at,
          state: 'unread',
        },
        {
          id: receipts[1]?.id,
          kind: 'question',
          from: 'coordinator',
          to: 'builder-1',
          conversation: receipts[1]?.id,
          sent_at: receipts[1]?.sent_at,
          state: 'unread',
          question: { state: 'pending' },
        },
      ],
      open: 2,
    });
    await receiving.close();
    await second.stop();
    await removeDataDirectory(directory);
  });
});
