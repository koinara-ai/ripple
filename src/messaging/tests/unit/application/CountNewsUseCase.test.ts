import { describe, expect, it, mock, spyOn } from 'bun:test';
import { CountNewsUseCase } from '@/messaging/application/CountNewsUseCase';
import { NewsService } from '@/messaging/application/NewsService';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-11T09:30:12.345Z');
const coordinator = AgentName.create('coordinator');

const createUseCase = () => {
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const news = new NewsService(
    messageRepository,
    new QuietNewsSignal(),
    { notify: mock() },
    new FixedClock(now),
  );
  // What the store holds for builder-1, as a commit leaves it.
  const store = async () => {
    const message = Message.send({
      sender: coordinator,
      recipient: AgentName.create('builder-1'),
      kind: Kind.create('note'),
      body: Body.create('Build it.'),
      sentAt: now,
      idempotencyKey: Maybe.none(),
    });
    await messageRepository.save(message);
  };
  return { transaction, store, countNews: new CountNewsUseCase(news, transaction) };
};

describe('Counting the news a pointer announces', () => {
  it("counts the agent's news", async () => {
    const { store, countNews } = createUseCase();
    await store();

    const count = await countNews.execute('builder-1');

    expect(count).toEqual({ unread: 1, other: 0 });
  });

  it('counts within one transaction of its own', async () => {
    const { transaction, store, countNews } = createUseCase();
    await store();
    spyOn(transaction, 'run').mockImplementationOnce(async (work) => {
      await store();
      const count = await work();
      await store();
      return count;
    });

    const count = await countNews.execute('builder-1');

    expect(count).toEqual({ unread: 2, other: 0 });
  });
});
