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
import { messageIdFormat, successOf, timestampFormat } from './toolCalls';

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

  it.todo('refuses each reply it cannot serve with its code, changing nothing');
  it.todo('lists conversations by latest activity, and the summaries of one conversation');
  it.todo('refuses a conversation or a cursor it cannot serve, with its code');
  it.todo('advertises reply and conversations with their arguments and hints');
});
