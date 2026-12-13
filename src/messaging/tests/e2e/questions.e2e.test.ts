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
import { refusalOf, successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

describe('Questions', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const connectPair = async (era: ProtocolEra, asker: string, asked: string) => {
    const asking = await connectAgent(daemon, await register(asker), era);
    const answering = await connectAgent(daemon, await register(asked), era);
    return { asking, answering };
  };
  const ask = async (client: Client, to: string, body = 'Which parser?') =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind: 'question', body } }));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`lists the pending questions an agent owes and those it asked, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-questioner`, `${era}-questioned`];
      const { asking, answering } = await connectPair(era, coordinator, builder);
      const owed = await ask(asking, builder);
      const counter = successOf(
        await answering.callTool({
          name: 'reply',
          arguments: { message: owed.id, kind: 'question', body: 'Fast or small?' },
        }),
      );

      const [builderQuestions, coordinatorQuestions] = [
        successOf(await answering.callTool({ name: 'questions', arguments: {} })),
        successOf(await asking.callTool({ name: 'questions', arguments: {} })),
      ];

      const pending = (id: unknown, from: string, to: string, state: string) => ({
        id,
        kind: 'question',
        from,
        to,
        conversation: owed.id,
        ...(id === owed.id ? {} : { reply_to: owed.id }),
        sent_at: expect.any(String),
        state,
        question: { state: 'pending' },
      });
      expect(builderQuestions).toEqual({
        owed: [pending(owed.id, coordinator, builder, 'acknowledged')],
        asked: [pending(counter.id, builder, coordinator, 'unread')],
      });
      expect(coordinatorQuestions).toEqual({
        owed: [pending(counter.id, builder, coordinator, 'unread')],
        asked: [pending(owed.id, coordinator, builder, 'acknowledged')],
      });
      await Promise.all([asking.close(), answering.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`settles a question with its first answer and refuses a second, naming the first, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-settling`, `${era}-settled`];
      const { asking, answering } = await connectPair(era, coordinator, builder);
      const question = await ask(asking, builder);
      const answer = successOf(
        await answering.callTool({
          name: 'reply',
          arguments: { message: question.id, kind: 'answer', body: 'The fast one.' },
        }),
      );

      const refusals = [
        refusalOf(
          await answering.callTool({
            name: 'reply',
            arguments: { message: question.id, kind: 'answer', body: 'The small one.' },
          }),
        ),
        refusalOf(
          await asking.callTool({ name: 'withdraw', arguments: { question: question.id } }),
        ),
      ];
      const read = successOf(
        await asking.callTool({ name: 'read', arguments: { ids: [question.id, answer.id] } }),
      );

      const answered = {
        code: 'question_answered',
        message: `${question.id} already has its answer, ${answer.id}. A question takes one answer.`,
        id: question.id,
        answer: answer.id,
      };
      expect(refusals).toEqual([answered, answered]);
      expect(read).toMatchObject({
        messages: [
          { id: question.id, question: { state: 'answered', answer: answer.id } },
          { id: answer.id, kind: 'answer', reply_to: question.id, body: 'The fast one.' },
        ],
      });
      expect(successOf(await asking.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: answer.id }],
        open: 1,
      });
      expect(successOf(await asking.callTool({ name: 'questions', arguments: {} }))).toEqual({
        owed: [],
        asked: [],
      });
      await Promise.all([asking.close(), answering.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`withdraws a pending question, which then refuses an answer and stays as it is, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-withdrawing`, `${era}-withdrawn-from`];
      const { asking, answering } = await connectPair(era, coordinator, builder);
      const question = await ask(asking, builder);

      const withdrawn = successOf(
        await asking.callTool({ name: 'withdraw', arguments: { question: question.id } }),
      );
      const answer = refusalOf(
        await answering.callTool({
          name: 'reply',
          arguments: { message: question.id, kind: 'answer', body: 'The fast one.' },
        }),
      );
      const again = successOf(
        await asking.callTool({ name: 'withdraw', arguments: { question: question.id } }),
      );

      expect(withdrawn).toEqual({
        question: {
          id: question.id,
          kind: 'question',
          from: coordinator,
          to: builder,
          conversation: question.id,
          sent_at: question.sent_at,
          state: 'unread',
          question: { state: 'abandoned', cause: 'withdrawn' },
        },
      });
      expect(answer).toEqual({
        code: 'question_abandoned',
        message: `${question.id} was abandoned: its asker withdrew it. It needs no answer.`,
        id: question.id,
        cause: 'withdrawn',
      });
      expect(again).toEqual(withdrawn);
      expect(successOf(await asking.callTool({ name: 'inbox', arguments: {} }))).toEqual({
        messages: [],
        open: 0,
      });
      expect(successOf(await answering.callTool({ name: 'questions', arguments: {} }))).toEqual({
        owed: [],
        asked: [],
      });
      await Promise.all([asking.close(), answering.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses each withdraw it cannot serve with its code, changing nothing, in the ${era} protocol era`, async () => {
      const [coordinator, builder, other] = [
        `${era}-unwithdrawn`,
        `${era}-unwithdrawn-to`,
        `${era}-unwithdrawn-other`,
      ];
      const { asking, answering } = await connectPair(era, coordinator, builder);
      const outsider = await connectAgent(daemon, await register(other), era);
      const question = await ask(asking, builder);
      const elsewhere = await ask(outsider, builder);
      const note = successOf(
        await asking.callTool({
          name: 'send',
          arguments: { to: builder, kind: 'note', body: 'Build the parser.' },
        }),
      );
      const calls = [
        { question: elsewhere.id },
        { question: note.id },
        { question: 'first' },
        {},
        { question: question.id, reason: 'Not needed.' },
      ];

      const refusals = [
        refusalOf(
          await answering.callTool({ name: 'withdraw', arguments: { question: question.id } }),
        ),
      ];
      for (const call of calls) {
        refusals.push(refusalOf(await asking.callTool({ name: 'withdraw', arguments: call })));
      }

      expect(refusals).toEqual([
        {
          code: 'not_sender',
          message: `${question.id} was asked by ${coordinator}: only its asker can withdraw it. Answer it instead.`,
          id: question.id,
        },
        {
          code: 'message_unknown',
          message: `${elsewhere.id} is not a message you sent or received.`,
          id: elsewhere.id,
        },
        {
          code: 'not_a_question',
          message: `${note.id} is a note, not a question: only a question can be withdrawn. There is nothing to withdraw.`,
          id: note.id,
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'question' }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'question' }),
        {
          code: 'invalid_argument',
          message: 'Unknown argument "reason". This tool takes question.',
          argument: 'reason',
        },
      ]);
      expect(successOf(await answering.callTool({ name: 'questions', arguments: {} }))).toEqual({
        owed: [
          expect.objectContaining({ id: question.id, question: { state: 'pending' } }),
          expect.objectContaining({ id: elsewhere.id, question: { state: 'pending' } }),
        ],
        asked: [],
      });
      await Promise.all([asking.close(), answering.close(), outsider.close()]);
    });
  }

  it('lists the 50 oldest questions owed and counts the rest', async () => {
    const { asking, answering } = await connectPair('modern', 'many-asking', 'many-asked');
    const asked = [];
    for (let count = 0; count < 51; count += 1) {
      asked.push((await ask(asking, 'many-asked')).id);
    }

    const questions = successOf(await answering.callTool({ name: 'questions', arguments: {} }));

    expect(Array.from(Object(questions).owed, (summary) => Object(summary).id)).toEqual(
      asked.slice(0, 50),
    );
    expect(questions).toMatchObject({ asked: [], owed_more: 1 });
    expect(questions).not.toHaveProperty('asked_more');
    await Promise.all([asking.close(), answering.close()]);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`advertises questions and withdraw with their arguments and hints, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-questions-listed`), era);

      const { tools } = await client.listTools();
      const unknownArgument = refusalOf(
        await client.callTool({ name: 'questions', arguments: { all: true } }),
      );

      expect(tools.find((tool) => tool.name === 'questions')).toMatchObject({
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
      });
      expect(tools.find((tool) => tool.name === 'withdraw')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: { question: { type: 'string', pattern: '^msg_[0-9a-hjkmnp-tv-z]{20}$' } },
          required: ['question'],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      });
      expect(unknownArgument).toEqual({
        code: 'invalid_argument',
        message: 'Unknown argument "all". This tool takes no arguments.',
        argument: 'all',
      });
      await client.close();
    });
  }
});

describe('Removing an agent with pending questions', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const register = async (name: string) => (await ripple('agent', 'add', name)).stdout.trim();
  const ask = async (client: Client, to: string) =>
    successOf(
      await client.callTool({
        name: 'send',
        arguments: { to, kind: 'question', body: 'Which parser?' },
      }),
    );

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`abandons every pending question the agent asked or was asked, in the ${era} protocol era`, async () => {
      const [leaving, staying, bystander] = [
        `${era}-leaving`,
        `${era}-staying`,
        `${era}-bystander`,
      ];
      const departing = await connectAgent(daemon, await register(leaving), era);
      const remaining = await connectAgent(daemon, await register(staying), era);
      const watching = await connectAgent(daemon, await register(bystander), era);
      const askedByLeaving = await ask(departing, staying);
      const askedOfLeaving = await ask(remaining, leaving);
      const unrelated = await ask(watching, staying);
      await departing.close();

      const removed = await ripple('agent', 'remove', leaving);
      const answer = refusalOf(
        await remaining.callTool({
          name: 'reply',
          arguments: { message: askedByLeaving.id, kind: 'answer', body: 'The fast one.' },
        }),
      );

      expect(removed).toEqual({
        stdout: `Removed ${leaving} and abandoned 2 pending questions.\n`,
        stderr: '',
        exitCode: 0,
      });
      const abandoned = { state: 'abandoned', cause: 'removed', removed: leaving };
      expect(answer).toEqual({
        code: 'question_abandoned',
        message: `${askedByLeaving.id} was abandoned: ${leaving} was removed. It needs no answer.`,
        id: askedByLeaving.id,
        cause: 'removed',
        removed: leaving,
      });
      expect(
        successOf(
          await remaining.callTool({
            name: 'read',
            arguments: { ids: [askedByLeaving.id, askedOfLeaving.id] },
          }),
        ),
      ).toMatchObject({
        messages: [
          { id: askedByLeaving.id, question: abandoned },
          { id: askedOfLeaving.id, question: abandoned },
        ],
      });
      expect(successOf(await remaining.callTool({ name: 'questions', arguments: {} }))).toEqual({
        owed: [expect.objectContaining({ id: unrelated.id, question: { state: 'pending' } })],
        asked: [],
      });
      expect(
        (await callOperatorApi(daemon, 'GET', `/operator/agents/${leaving}/inbox`)).body,
      ).toMatchObject({ messages: [{ id: askedOfLeaving.id, question: abandoned }], open: 1 });
      await Promise.all([remaining.close(), watching.close()]);
    });
  }

  it('reports through the operator API how many questions a removal abandoned, once', async () => {
    const asking = await connectAgent(daemon, await register('api-asking'), 'modern');
    await register('api-removed');
    await ask(asking, 'api-removed');

    const answers = [
      await callOperatorApi(daemon, 'POST', '/operator/agents/api-removed/remove'),
      await callOperatorApi(daemon, 'POST', '/operator/agents/api-removed/remove'),
    ];

    expect(answers).toEqual([
      {
        status: 200,
        body: { name: 'api-removed', abandoned: 1, rejected: 0, already_removed: false },
      },
      {
        status: 200,
        body: { name: 'api-removed', abandoned: 0, rejected: 0, already_removed: true },
      },
    ]);
    await asking.close();
  });
});
