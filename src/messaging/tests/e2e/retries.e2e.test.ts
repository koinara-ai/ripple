import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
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
      const conflict = refusalOf(
        await answering.callTool({
          name: 'reply',
          arguments: { ...keyed, body: 'The small one.' },
        }),
      );

      expect(again).toEqual({ ...first, replay: true });
      expect(conflict).toEqual({
        code: 'idempotency_key_conflict',
        message: `You already sent ${first.id} with the idempotency key "answer-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
        existing: first.id,
      });
      expect(successOf(await asking.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: first.id }],
        open: 1,
      });
      await Promise.all([asking.close(), answering.close()]);
    });
  }
});
