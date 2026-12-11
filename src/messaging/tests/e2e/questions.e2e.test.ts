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
import { refusalOf, successOf } from './toolCalls';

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
});
