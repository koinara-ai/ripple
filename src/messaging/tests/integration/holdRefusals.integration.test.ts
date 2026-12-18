import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import { refusalOf, successOf } from '@/messaging/tests/e2e/toolCalls';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
} from '@/shared/tests/integration/inProcessDaemon';

// The refusal codes of hooks, as an agent receives them through the MCP endpoint (ADR 0017):
// a daemon whose send gate refuses what goes to outside-* and whose deliver gate holds answers
// and what goes to held-*.
describe.each(['modern', 'legacy'] as const)(
  'The refusals of hooks, through the tools, in the %s protocol era',
  (era) => {
    let daemon: InProcessDaemon;
    let lead: Client;
    let builder: Client;

    beforeEach(async () => {
      daemon = await startInProcessDaemon(
        undefined,
        undefined,
        hookSetOf([
          {
            name: 'outside',
            on: 'send',
            to: 'outside-*',
            decide: 'refuse',
            reason: 'Not for outside.',
          },
          { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
          { name: 'wait', on: 'deliver', to: 'held-*', decide: 'hold', reason: 'Wait.' },
        ]),
      );
      lead = await connectInProcess(daemon, await daemon.addAgent('lead'), era);
      builder = await connectInProcess(daemon, await daemon.addAgent('builder'), era);
      await daemon.addAgent('outside-1');
      await daemon.addAgent('held-1');
    });

    afterEach(async () => {
      await Promise.all([lead.close(), builder.close()]);
      await daemon.stop();
    });

    it('refuses a send a hook refuses with message_refused, naming the hook, its reason and the recipient', async () => {
      const refusal = refusalOf(
        await lead.callTool({
          name: 'send',
          arguments: { to: ['builder', 'outside-1'], kind: 'note', body: 'Ready.' },
        }),
      );

      // The daemon writes the record to its store, not to memory.
      expect(daemon.store.query('select sender, recipient, hook from refusals').all()).toEqual([
        { sender: 'lead', recipient: 'outside-1', hook: 'outside' },
      ]);
      expect(refusal).toEqual({
        code: 'message_refused',
        message:
          'The hook outside refused this message: Not for outside. No message was stored. Change the message and send it again, or tell your operator.',
        hook: 'outside',
        reason: 'Not for outside.',
        to: 'outside-1',
      });
    });

    it('refuses a second answer while the first is held with answer_held', async () => {
      const question = successOf(
        await lead.callTool({
          name: 'send',
          arguments: { to: 'builder', kind: 'question', body: 'Which parser?' },
        }),
      );
      const answer = successOf(
        await builder.callTool({
          name: 'reply',
          arguments: { message: question.id, kind: 'answer', body: 'The fast one.' },
        }),
      );

      const refusal = refusalOf(
        await builder.callTool({
          name: 'reply',
          arguments: { message: question.id, kind: 'answer', body: 'The small one.' },
        }),
      );

      expect(refusal).toEqual({
        code: 'answer_held',
        message: `${question.id} has an answer, ${answer.id}, held for your operator. Wait for news, or tell your operator.`,
        id: question.id,
        answer: answer.id,
      });
    });

    it('refuses a reply to your own held message with message_withheld', async () => {
      const held = successOf(
        await lead.callTool({
          name: 'send',
          arguments: { to: 'held-1', kind: 'note', body: 'Held.' },
        }),
      );

      const refusal = refusalOf(
        await lead.callTool({
          name: 'reply',
          arguments: { message: held.id, kind: 'note', body: 'More.' },
        }),
      );

      expect(refusal).toEqual({
        code: 'message_withheld',
        message: `${held.id} is held for your operator and has not reached its recipient, so it takes no reply. Wait for news, or tell your operator.`,
        id: held.id,
        state: 'held',
      });
    });
  },
);
