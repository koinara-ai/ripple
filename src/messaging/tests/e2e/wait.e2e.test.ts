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
import { successOf, textOf } from './toolCalls';

describe('Waiting for news', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const connectPair = async (era: ProtocolEra, sender: string, waiter: string) => {
    const sending = await connectAgent(daemon, await register(sender), era);
    const waiting = await connectAgent(daemon, await register(waiter), era);
    return { sending, waiting };
  };
  const send = async (client: Client, to: string, kind: string, body: string) =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind, body } }));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`returns the unread messages, now read, and the abandonments untold, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-news-sender`, `${era}-news-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      const question = await send(sending, builder, 'question', 'Which parser?');
      await waiting.callTool({ name: 'read', arguments: {} });
      await sending.callTool({ name: 'withdraw', arguments: { question: question.id } });
      const note = await send(sending, builder, 'note', 'Build the lexer instead.');

      const news = successOf(
        await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } }),
      );

      expect(news).toEqual({
        messages: [
          {
            id: note.id,
            kind: 'note',
            from: coordinator,
            to: builder,
            conversation: note.id,
            sent_at: note.sent_at,
            state: 'read',
            body: 'Build the lexer instead.',
          },
        ],
        abandoned: [
          {
            id: question.id,
            kind: 'question',
            from: coordinator,
            to: builder,
            conversation: question.id,
            sent_at: question.sent_at,
            state: 'read',
            question: { state: 'abandoned', cause: 'withdrawn' },
          },
        ],
        unread_left: 0,
      });
      expect(
        textOf(await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } })),
      ).toBe('{"messages":[],"abandoned":[],"unread_left":0}');
      await Promise.all([sending.close(), waiting.close()]);
    });
  }
});
