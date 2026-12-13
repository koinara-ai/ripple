import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  connectAgent,
  createDataDirectory,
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

describe('Retrying a reply with its idempotency key', () => {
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
    it(`replays an answer repeated with its key, and refuses the key for other content, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-retried-by`, `${era}-retrying-reply`];
      const asking = await connectAgent(daemon, await register(coordinator), era);
      const answering = await connectAgent(daemon, await register(builder), era);
      const question = successOf(
        await asking.callTool({
          name: 'send',
          arguments: { to: builder, kind: 'question', body: 'Which parser?' },
        }),
      );
      const keyed = {
        message: question.id,
        kind: 'answer',
        body: 'The fast one.',
        idempotency_key: 'answer-1',
      };
      const first = successOf(await answering.callTool({ name: 'reply', arguments: keyed }));

      const again = successOf(await answering.callTool({ name: 'reply', arguments: keyed }));
      const refusals = [];
      for (const call of [
        { ...keyed, body: 'The small one.' },
        { ...keyed, idempotency_key: 'answer 2' },
        { ...keyed, idempotency_key: 2 },
        { ...keyed, idempotency_key: 'answer-2' },
      ]) {
        refusals.push(refusalOf(await answering.callTool({ name: 'reply', arguments: call })));
      }

      expect(again).toEqual({ ...first, replay: true });
      expect(refusals).toEqual([
        {
          code: 'idempotency_key_conflict',
          message: `You already sent ${first.id} with the idempotency key "answer-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
          existing: first.id,
        },
        expect.objectContaining({ code: 'invalid_argument', argument: 'idempotency_key' }),
        expect.objectContaining({ code: 'invalid_argument', argument: 'idempotency_key' }),
        expect.objectContaining({
          code: 'question_answered',
          id: question.id,
          answer: first.id,
        }),
      ]);
      expect(successOf(await asking.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: first.id }],
        open: 1,
      });
      await Promise.all([asking.close(), answering.close()]);
    });
  }
});

describe('Idempotency keys across a daemon restart', () => {
  it('still replay a send and a reply after the daemon stops and starts again', async () => {
    const directory = await createDataDirectory();
    const first = await startDaemon(directory);
    const register = async (name: string) =>
      (await runRipple(['agent', 'add', name], operatorEnvironment(first))).stdout.trim();
    const coordinatorToken = await register('coordinator');
    const builderToken = await register('builder-1');
    const sending = await connectAgent(first, coordinatorToken, 'modern');
    const replying = await connectAgent(first, builderToken, 'modern');
    const keyedSend = {
      to: 'builder-1',
      kind: 'question',
      body: 'Which parser?',
      idempotency_key: 'question-1',
    };
    const sent = successOf(await sending.callTool({ name: 'send', arguments: keyedSend }));
    const keyedReply = {
      message: sent.id,
      kind: 'answer',
      body: 'The fast one.',
      idempotency_key: 'answer-1',
    };
    const replied = successOf(await replying.callTool({ name: 'reply', arguments: keyedReply }));
    await Promise.all([sending.close(), replying.close()]);
    await first.stop();

    const second = await startDaemon(directory);
    const sendingAgain = await connectAgent(second, coordinatorToken, 'legacy');
    const replyingAgain = await connectAgent(second, builderToken, 'legacy');
    const replays = [
      successOf(await sendingAgain.callTool({ name: 'send', arguments: keyedSend })),
      successOf(await replyingAgain.callTool({ name: 'reply', arguments: keyedReply })),
    ];

    expect(replays).toEqual([
      { ...sent, replay: true },
      { ...replied, replay: true },
    ]);
    expect(successOf(await sendingAgain.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
      messages: [{ id: replied.id }],
      open: 1,
    });
    expect(successOf(await replyingAgain.callTool({ name: 'inbox', arguments: {} }))).toEqual({
      messages: [],
      open: 0,
    });
    await Promise.all([sendingAgain.close(), replyingAgain.close()]);
    await second.stop();
    await removeDataDirectory(directory);
  });
});
