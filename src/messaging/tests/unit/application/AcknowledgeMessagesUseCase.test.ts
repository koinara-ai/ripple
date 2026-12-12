import { describe, expect, it, mock } from 'bun:test';
import { AcknowledgeMessagesUseCase } from '@/messaging/application/AcknowledgeMessagesUseCase';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf, tokenRefusal } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const sentAt = '2026-12-11T09:30:12.345Z';
const acknowledgedAt = '2026-12-11T09:35:00.000Z';

const note = (sender: string, to: string) => ({
  sender,
  token: tokenOf(sender),
  to,
  kind: 'note',
  body: 'Build it.',
});

const createUseCases = (now = acknowledgedAt) => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const news = new NewsService(
    messageRepository,
    new QuietNewsSignal(),
    { notify: mock() },
    new FixedClock(new Date(sentAt)),
  );
  return {
    agentRepository,
    messageRepository,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
      news,
    ),
    acknowledgeMessages: new AcknowledgeMessagesUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      new FixedClock(new Date(now)),
    ),
  };
};

const statesOf = async (messageRepository: InMemoryMessageRepository, ids: string[]) =>
  Promise.all(
    ids.map(async (id) =>
      (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives(),
    ),
  );

const sendNotes = async (sendMessage: SendMessageUseCase, count: number): Promise<string[]> => {
  const sent = [];
  for (let sending = 0; sending < count; sending += 1) {
    sent.push((await sendOne(sendMessage, note('coordinator', 'builder-1'))).id);
  }
  return sent;
};

describe('Acknowledging messages', () => {
  it('acknowledges every message named, recording when, so it leaves the inbox', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const first = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const second = await sendOne(sendMessage, note('builder-2', 'builder-1'));

    await acknowledgeMessages.execute('builder-1', tokenOf('builder-1'), [first.id, second.id]);

    expect(await statesOf(messageRepository, [first.id, second.id])).toMatchObject([
      { state: 'acknowledged', acknowledgedAt },
      { state: 'acknowledged', acknowledgedAt },
    ]);
    expect(await messageRepository.countOpenMessages(AgentName.create('builder-1'))).toBe(0);
  });

  it('succeeds again on an acknowledged message, keeping when it was first acknowledged', async () => {
    const first = createUseCases();
    const sent = await sendOne(first.sendMessage, note('coordinator', 'builder-1'));
    await first.acknowledgeMessages.execute('builder-1', tokenOf('builder-1'), [sent.id]);
    const later = new AcknowledgeMessagesUseCase(
      new AgentLookupService(first.agentRepository),
      new MessageLookupService(first.messageRepository),
      first.messageRepository,
      new ImmediateTransaction(),
      new FixedClock(new Date('2026-12-11T10:00:00.000Z')),
    );

    await later.execute('builder-1', tokenOf('builder-1'), [sent.id]);

    expect(await statesOf(first.messageRepository, [sent.id])).toMatchObject([
      { state: 'acknowledged', acknowledgedAt },
    ]);
  });

  it('refuses the whole call when one id is not a message the agent sent or received', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const mine = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const others = await sendOne(sendMessage, note('coordinator', 'builder-2'));
    const unknown = MessageId.generate().toPrimitives();

    const refusals = await Promise.all(
      [others.id, unknown].map((id) =>
        acknowledgeMessages
          .execute('builder-1', tokenOf('builder-1'), [mine.id, id])
          .catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      { code: 'message_unknown', details: { id: others.id } },
      { code: 'message_unknown', details: { id: unknown } },
    ]);
    expect(await statesOf(messageRepository, [mine.id, others.id])).toMatchObject([
      { state: 'unread' },
      { state: 'unread' },
    ]);
  });

  it('refuses the whole call when the agent sent one of the messages, acknowledging none', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const received = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const sent = await sendOne(sendMessage, note('builder-1', 'coordinator'));

    const acknowledge = acknowledgeMessages.execute('builder-1', tokenOf('builder-1'), [
      received.id,
      sent.id,
    ]);

    await expect(acknowledge).rejects.toMatchObject({
      code: 'not_recipient',
      message: `You sent ${sent.id}: only its recipient can reply to it or acknowledge it. Send a new message instead.`,
      details: { id: sent.id },
    });
    expect(await statesOf(messageRepository, [received.id, sent.id])).toMatchObject([
      { state: 'unread' },
      { state: 'unread' },
    ]);
  });

  it('acknowledges 100 messages in one call', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const sent = await sendNotes(sendMessage, 100);

    await acknowledgeMessages.execute('builder-1', tokenOf('builder-1'), sent);

    expect(await messageRepository.countOpenMessages(AgentName.create('builder-1'))).toBe(0);
  });

  it('refuses ids that are none, more than 100, repeated or malformed, acknowledging none', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const sent = await sendNotes(sendMessage, 100);
    const [first = ''] = sent;
    const lists = [[], [...sent, MessageId.generate().toPrimitives()], [first, first], ['first']];

    const refusals = await Promise.all(
      lists.map((ids) =>
        acknowledgeMessages
          .execute('builder-1', tokenOf('builder-1'), ids)
          .catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject(
      lists.map(() => ({ code: 'invalid_argument', details: { argument: 'ids' } })),
    );
    expect(await messageRepository.countOpenMessages(AgentName.create('builder-1'))).toBe(100);
  });

  it('acknowledges new and already acknowledged messages together, keeping each first time', async () => {
    const first = createUseCases();
    const handled = await sendOne(first.sendMessage, note('coordinator', 'builder-1'));
    const fresh = await sendOne(first.sendMessage, note('coordinator', 'builder-1'));
    await first.acknowledgeMessages.execute('builder-1', tokenOf('builder-1'), [handled.id]);
    const later = new AcknowledgeMessagesUseCase(
      new AgentLookupService(first.agentRepository),
      new MessageLookupService(first.messageRepository),
      first.messageRepository,
      new ImmediateTransaction(),
      new FixedClock(new Date('2026-12-11T10:00:00.000Z')),
    );

    await later.execute('builder-1', tokenOf('builder-1'), [handled.id, fresh.id]);

    expect(await statesOf(first.messageRepository, [handled.id, fresh.id])).toMatchObject([
      { state: 'acknowledged', acknowledgedAt },
      { state: 'acknowledged', acknowledgedAt: '2026-12-11T10:00:00.000Z' },
    ]);
  });
});

describe('Acknowledging for an agent whose token is not the one the call came with', () => {
  it('refuses with token_invalid and acknowledges nothing', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const sent = await sendOne(sendMessage, note('coordinator', 'builder-1'));

    const acknowledge = acknowledgeMessages.execute('builder-1', tokenOf('builder-2'), [sent.id]);

    await expect(acknowledge).rejects.toMatchObject(tokenRefusal);
    expect(await statesOf(messageRepository, [sent.id])).toMatchObject([{ state: 'unread' }]);
  });
});
