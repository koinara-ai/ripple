import { describe, expect, it, mock, spyOn } from 'bun:test';
import { CountNewsUseCase } from '@/messaging/application/CountNewsUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import { ReadMessagesUseCase } from '@/messaging/application/ReadMessagesUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';

const note = (sender: string, to: string) => ({
  sender,
  to: [to],
  kind: 'note',
  body: 'Build it.',
});

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), `hash-${name}`),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  return {
    transaction,
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date('2026-12-11T09:30:12.345Z')),
      new NewsAnnouncementService(new QuietNewsSignal(), { notify: mock() }),
    ),
    readMessages: new ReadMessagesUseCase(
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      new FixedClock(new Date('2026-12-11T09:31:00.000Z')),
    ),
    countNews: new CountNewsUseCase(messageRepository, transaction),
  };
};

describe('Counting the news a pointer announces', () => {
  it("counts the agent's unread messages and nobody else's", async () => {
    const { sendMessage, countNews } = createUseCases();
    await sendMessage.execute(note('coordinator', 'builder-1'));
    await sendMessage.execute(note('builder-2', 'builder-1'));
    await sendMessage.execute(note('coordinator', 'builder-2'));

    const count = await countNews.execute('builder-1');

    expect(count).toBe(2);
  });
  it('leaves out the messages the agent has already read', async () => {
    const { sendMessage, readMessages, countNews } = createUseCases();
    const [first] = await sendMessage.execute(note('coordinator', 'builder-1'));
    await sendMessage.execute(note('builder-2', 'builder-1'));
    await readMessages.execute('builder-1', [first.id]);

    const count = await countNews.execute('builder-1');

    expect(count).toBe(1);
  });
  it('counts within one transaction of its own', async () => {
    const { transaction, sendMessage, countNews } = createUseCases();
    await sendMessage.execute(note('coordinator', 'builder-1'));
    spyOn(transaction, 'run').mockImplementationOnce(async (work) => {
      await sendMessage.execute(note('builder-2', 'builder-1'));
      const count = await work();
      await sendMessage.execute(note('builder-2', 'builder-1'));
      return count;
    });

    const count = await countNews.execute('builder-1');

    expect(count).toBe(2);
  });
});
