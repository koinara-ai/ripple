import { describe, expect, it, spyOn } from 'bun:test';
import { NewsAnnouncementService } from '../../../application/NewsAnnouncementService';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { MessageId } from '../../../domain/value-objects/MessageId';
import { SilentNotifier } from '../../../infrastructure/adapters/SilentNotifier';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';
import { QuietNewsSignal } from '../../fakes/QuietNewsSignal';

const sentAt = '2026-12-11T09:30:12.345Z';

const createUseCase = () => {
  const removed = Agent.register(AgentName.create('retired'), 'hash-r');
  removed.remove();
  const agentRepository = new InMemoryAgentRepository([
    Agent.register(AgentName.create('coordinator'), 'hash-c'),
    Agent.register(AgentName.create('builder-1'), 'hash-b'),
    removed,
  ]);
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const newsSignal = new QuietNewsSignal();
  return {
    agentRepository,
    messageRepository,
    transaction,
    newsSignal,
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
      new NewsAnnouncementService(newsSignal, new SilentNotifier()),
    ),
  };
};

const everyInbox = ['coordinator', 'builder-1', 'retired'].map((name) => AgentName.create(name));

const storedCount = async (messageRepository: InMemoryMessageRepository) => {
  const counts = await Promise.all(
    everyInbox.map((agent) => messageRepository.countOpenMessages(agent)),
  );
  return counts.reduce((total, count) => total + count, 0);
};

const fromCoordinator = { sender: 'coordinator', to: 'builder-1', kind: 'note', body: 'Build it.' };

describe('Sending a message', () => {
  it('stores a note in the recipient inbox, unread, and gives the sender a receipt', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const receipt = await sendMessage.execute(fromCoordinator);

    expect(receipt).toEqual({
      id: receipt.id,
      conversation: receipt.id,
      to: 'builder-1',
      sent_at: sentAt,
      replay: false,
    });
    const stored = await messageRepository.findById(MessageId.create(receipt.id, 'id'));
    expect(stored.getOrThrow().toPrimitives()).toEqual({
      id: receipt.id,
      kind: 'note',
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: receipt.id,
      sentAt,
      state: 'unread',
      body: 'Build it.',
    });
  });

  it('stores a question pending and a result, each with the idempotency key given', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const receipts = [
      await sendMessage.execute({ ...fromCoordinator, kind: 'question', idempotencyKey: 'q-1' }),
      await sendMessage.execute({ ...fromCoordinator, kind: 'result', idempotencyKey: 'r-1' }),
    ];

    const stored = await Promise.all(
      receipts.map(async (receipt) =>
        (await messageRepository.findById(MessageId.create(receipt.id, 'id')))
          .getOrThrow()
          .toPrimitives(),
      ),
    );
    expect(stored).toMatchObject([
      { kind: 'question', question: { state: 'pending' }, idempotencyKey: 'q-1' },
      { kind: 'result', idempotencyKey: 'r-1' },
    ]);
    expect(stored[1]).not.toHaveProperty('question');
  });

  it('refuses a recipient that no agent is named, well formed or not, and stores nothing', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const refusals = await Promise.all(
      ['nobody', 'Builder-1'].map((to) =>
        sendMessage.execute({ ...fromCoordinator, to }).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      {
        code: 'recipient_unknown',
        message: 'No agent is named "nobody". Call agents for the names you can send to.',
      },
      { code: 'recipient_unknown' },
    ]);
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('refuses a removed recipient, which will never read a message, and stores nothing', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const send = sendMessage.execute({ ...fromCoordinator, to: 'retired' });

    await expect(send).rejects.toMatchObject({
      code: 'recipient_removed',
      message: 'retired was removed and will never read a message.',
    });
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('refuses a message to its own sender', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const send = sendMessage.execute({ ...fromCoordinator, to: 'coordinator' });

    await expect(send).rejects.toMatchObject({ code: 'recipient_self' });
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('refuses an address with @ before looking for its agent', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const send = sendMessage.execute({ ...fromCoordinator, to: 'builder-1@laptop' });

    await expect(send).rejects.toMatchObject({ code: 'address_unsupported' });
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('refuses an answer, which is only ever a reply, before judging the address', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const send = sendMessage.execute({ ...fromCoordinator, to: 'nobody@laptop', kind: 'answer' });

    await expect(send).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'kind' },
    });
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('refuses a body that is too long or not plain text, before judging the address', async () => {
    const { messageRepository, sendMessage } = createUseCase();
    const bodies = ['y'.repeat(20_001), '   ', 'line\r\n'];

    const refusals = await Promise.all(
      bodies.map((body) =>
        sendMessage
          .execute({ ...fromCoordinator, to: 'nobody', body })
          .catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      { code: 'body_too_long', details: { limit: 20_000 } },
      { code: 'invalid_argument', details: { argument: 'body' } },
      { code: 'invalid_argument', details: { argument: 'body' } },
    ]);
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('refuses a malformed idempotency key, before judging the address', async () => {
    const { messageRepository, sendMessage } = createUseCase();

    const send = sendMessage.execute({ ...fromCoordinator, to: 'nobody', idempotencyKey: 'a b' });

    await expect(send).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'idempotency_key' },
    });
    expect(await storedCount(messageRepository)).toBe(0);
  });

  it('answers a repeated send with its first receipt, marked as a replay, storing nothing new', async () => {
    const { messageRepository, sendMessage } = createUseCase();
    const keyed = { ...fromCoordinator, kind: 'question', idempotencyKey: 'q-1' };
    const first = await sendMessage.execute(keyed);

    const again = await sendMessage.execute(keyed);

    expect(again).toEqual({ ...first, replay: true });
    expect(await messageRepository.countOpenMessages(AgentName.create('builder-1'))).toBe(1);
  });

  it('answers a replay before judging the address, even when its recipient was removed since', async () => {
    const { agentRepository, sendMessage } = createUseCase();
    const keyed = { ...fromCoordinator, idempotencyKey: 'k-1' };
    const first = await sendMessage.execute(keyed);
    const recipient = (
      await agentRepository.findByName(AgentName.create('builder-1'))
    ).getOrThrow();
    recipient.remove();
    await agentRepository.save(recipient);

    const again = await sendMessage.execute(keyed);

    expect(again).toEqual({ ...first, replay: true });
  });

  it('refuses a key used for other content, naming the first message and storing nothing', async () => {
    const { messageRepository, sendMessage } = createUseCase();
    const first = await sendMessage.execute({ ...fromCoordinator, idempotencyKey: 'k-1' });

    const send = sendMessage.execute({
      ...fromCoordinator,
      body: 'Something else.',
      idempotencyKey: 'k-1',
    });

    await expect(send).rejects.toMatchObject({
      code: 'idempotency_key_conflict',
      message: `You already sent ${first.id} with the idempotency key "k-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
      details: { existing: first.id },
    });
    expect(await messageRepository.countOpenMessages(AgentName.create('builder-1'))).toBe(1);
  });

  it('lets two senders use the same key for different messages', async () => {
    const { messageRepository, sendMessage } = createUseCase();
    const first = await sendMessage.execute({ ...fromCoordinator, idempotencyKey: 'k-1' });

    const second = await sendMessage.execute({
      sender: 'builder-1',
      to: 'coordinator',
      kind: 'result',
      body: 'Done.',
      idempotencyKey: 'k-1',
    });

    expect(second.id).not.toBe(first.id);
    expect(second.replay).toBe(false);
    expect(await messageRepository.countOpenMessages(AgentName.create('coordinator'))).toBe(1);
  });

  it('announces the message to its recipient once it is committed', async () => {
    const { transaction, newsSignal, sendMessage } = createUseCase();
    const events: string[] = [];
    spyOn(transaction, 'run').mockImplementation(async (work) => {
      const result = await work();
      events.push('commit');
      return result;
    });
    spyOn(newsSignal, 'raise').mockImplementation((agents) => {
      events.push(`raise ${agents.map((agent) => agent.value).join(', ')}`);
    });

    await sendMessage.execute(fromCoordinator);

    expect(events).toEqual(['commit', 'raise builder-1']);
  });

  it('announces nothing for a refused send or a replay, which store nothing new', async () => {
    const { newsSignal, sendMessage } = createUseCase();
    const keyed = { ...fromCoordinator, idempotencyKey: 'k-1' };
    await sendMessage.execute(keyed);
    const raise = spyOn(newsSignal, 'raise');

    await sendMessage.execute(keyed);
    await sendMessage.execute({ ...fromCoordinator, to: 'retired' }).catch(() => 'refused');

    expect(raise).not.toHaveBeenCalled();
  });
});
