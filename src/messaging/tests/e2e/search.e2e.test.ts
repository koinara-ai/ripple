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
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf } from './toolCalls';

describe('Searching messages', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const send = async (client: Client, to: string, kind: string, body: string) =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind, body } }));
  const search = async (client: Client, args: Record<string, unknown>) =>
    successOf(await client.callTool({ name: 'search', arguments: args }));
  const idsOf = (found: Record<string, unknown>) =>
    Array.from(Object(found).messages, (message) => Object(message).id);

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`finds messages by text, by sender and by kind, newest first and without content, in the ${era} protocol era`, async () => {
      const [coordinator, builder, reviewer] = [
        `${era}-search-lead`,
        `${era}-search-builder`,
        `${era}-search-reviewer`,
      ];
      const lead = await connectAgent(daemon, await register(coordinator), era);
      const building = await connectAgent(daemon, await register(builder), era);
      const reviewing = await connectAgent(daemon, await register(reviewer), era);
      // Listing the tools first makes the client check each result against its output schema.
      await building.listTools();
      const task = await send(lead, builder, 'note', 'Build the École parser.');
      const asked = await send(reviewing, builder, 'question', 'Which PARSER did you pick?');
      await send(lead, reviewer, 'note', 'Review the parser.');
      const done = await send(building, coordinator, 'result', 'The parser is merged.');

      const [byText, byWords, bySender, byKind] = [
        await search(building, { text: 'parser' }),
        await search(building, { text: 'école  BUILD' }),
        await search(building, { from: coordinator }),
        await search(building, { kind: 'question', text: 'parser' }),
      ];

      expect(idsOf(byText)).toEqual([done.id, asked.id, task.id]);
      expect(idsOf(byWords)).toEqual([task.id]);
      expect(idsOf(bySender)).toEqual([task.id]);
      expect(byKind).toEqual({
        messages: [
          {
            id: asked.id,
            kind: 'question',
            from: reviewer,
            to: builder,
            conversation: asked.id,
            sent_at: asked.sent_at,
            state: 'unread',
            question: { state: 'pending' },
          },
        ],
      });
      await Promise.all([lead.close(), building.close(), reviewing.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses a search without criteria or with an argument it does not take, and changes nothing, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-refused-lead`, `${era}-refused-builder`];
      const lead = await connectAgent(daemon, await register(coordinator), era);
      const building = await connectAgent(daemon, await register(builder), era);
      const task = await send(lead, builder, 'note', 'Build the parser.');
      await register(`${era}-refused-other`);
      const others = await send(lead, `${era}-refused-other`, 'note', 'Not yours.');
      const calls = [
        { text: 'parser', cursor: others.id },
        {},
        { text: 'parser', query: 'parser' },
        { from: `${era}-nobody` },
        { kind: 'task' },
        { text: ' ' },
      ];

      const refusals = [];
      for (const call of calls) {
        refusals.push(refusalOf(await building.callTool({ name: 'search', arguments: call })));
      }

      expect(refusals).toEqual([
        expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }),
        {
          code: 'invalid_argument',
          message: 'Give text, from or kind: search needs at least one.',
          argument: 'text',
        },
        {
          code: 'invalid_argument',
          message: 'Unknown argument "query". This tool takes text, from, kind, cursor.',
          argument: 'query',
        },
        {
          code: 'invalid_argument',
          message: `No agent is named "${era}-nobody". The agents tool and ripple agent list show the names.`,
          argument: 'from',
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'kind' }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'text' }),
      ]);
      expect(await search(building, { text: 'parser' })).toMatchObject({
        messages: [{ id: task.id, state: 'unread' }],
      });
      expect(successOf(await building.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: task.id, state: 'unread' }],
      });
      await Promise.all([lead.close(), building.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`pages 51 matches as 50 with next_cursor, then the last one, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-paged-lead`, `${era}-paged-builder`];
      const lead = await connectAgent(daemon, await register(coordinator), era);
      const building = await connectAgent(daemon, await register(builder), era);
      const sent = [];
      for (let step = 1; step <= 51; step += 1) {
        sent.push(await send(lead, builder, 'note', `Parser step ${step}.`));
      }
      const oldest = sent[0]?.id;

      const firstPage = await search(building, { text: 'parser' });
      const lastPage = await search(building, { text: 'parser', cursor: firstPage.next_cursor });

      expect(idsOf(firstPage)).toHaveLength(50);
      expect(firstPage.next_cursor).toBe(sent[1]?.id);
      expect(idsOf(lastPage)).toEqual([oldest]);
      expect(lastPage.next_cursor).toBeUndefined();
      await Promise.all([lead.close(), building.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`advertises search with its arguments, its result and its hints, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-search-listed`), era);

      const { tools } = await client.listTools();

      expect(tools.find((tool) => tool.name === 'search')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', minLength: 1, maxLength: 200 },
            from: { type: 'string', pattern: '^[a-z]([a-z0-9-]{0,30}[a-z0-9])?$' },
            kind: { type: 'string', enum: ['note', 'question', 'answer', 'result'] },
            cursor: { type: 'string', pattern: '^msg_[0-9a-hjkmnp-tv-z]{20}$' },
          },
          additionalProperties: false,
        },
        outputSchema: { type: 'object', required: ['messages'] },
        annotations: { readOnlyHint: true, openWorldHint: false },
      });
      await client.close();
    });
  }
});
