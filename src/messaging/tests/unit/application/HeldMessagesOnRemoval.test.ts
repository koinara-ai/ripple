import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const now = new Date('2026-12-13T10:10:00.000Z');

// Every message to the builder is held; messages to the lead are not.
const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder', 'reviewer'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const notifier = { notify: mock(), forget: mock() };
  const useCases = inMemoryUseCases({
    agentRepository,
    messageRepository,
    notifier,
    clock: new FixedClock(now),
    hookSet: hookSetOf([
      { name: 'wait', on: 'deliver', to: 'builder', decide: 'hold', reason: 'Check it.' },
    ]),
  });
  const send = async (sender: string, to: string, kind = 'note') =>
    (
      await useCases.sendMessage.execute({
        sender,
        token: tokenOf(sender),
        to: [to],
        kind,
        body: `A ${kind}.`,
      })
    )[0].id;
  const stored = async (id: string) =>
    (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();
  const notified = () => notifier.notify.mock.calls.map(([agent]) => (agent as AgentName).value);
  return { messageRepository, notifier, notified, send, stored, ...useCases };
};

describe('A held question withdrawn', () => {
  it('is abandoned, tells its recipient nothing, and stays hidden from it', async () => {
    const { send, stored, withdrawQuestion, notifier, notified, listInbox, countNews } =
      createUseCases();
    const question = await send('lead', 'builder', 'question');
    notifier.notify.mockClear();

    await withdrawQuestion.execute('lead', tokenOf('lead'), question);

    expect(await stored(question)).toMatchObject({
      question: { state: 'abandoned', cause: 'withdrawn' },
      hold: { state: 'held' },
    });
    expect(notified()).toEqual([]);
    expect((await listInbox.execute('builder')).messages).toEqual([]);
    expect(await countNews.execute('builder')).toEqual({ unread: 0, other: 0 });
  });
});

describe('Removing an agent with held messages', () => {
  it('rejects every message held for it, abandoning a held question as removed, and tells each sender', async () => {
    const { send, stored, removeAgent, notified, notifier } = createUseCases();
    const note = await send('lead', 'builder');
    const question = await send('reviewer', 'builder', 'question');
    const hooksRun = (await stored(note)).hold?.hooksRun;
    notifier.notify.mockClear();

    const removal = await removeAgent.execute('builder');

    expect(removal).toEqual({ name: 'builder', abandoned: 1, rejected: 2, already_removed: false });
    expect(await stored(note)).toMatchObject({ hold: { state: 'rejected', hooksRun } });
    expect(await stored(question)).toMatchObject({
      hold: { state: 'rejected' },
      question: { state: 'abandoned', cause: 'removed', removed: 'builder' },
    });
    expect(notified().toSorted()).toEqual(['lead', 'reviewer']);
  });

  it('keeps a message held from the removed agent held', async () => {
    const { send, stored, removeAgent } = createUseCases();
    const held = await send('reviewer', 'builder');

    const removal = await removeAgent.execute('reviewer');

    expect(removal).toEqual({
      name: 'reviewer',
      abandoned: 0,
      rejected: 0,
      already_removed: false,
    });
    expect(await stored(held)).toMatchObject({ hold: { state: 'held' } });
  });

  it('abandons a held question as removed when its sender is removed, keeping it held and telling its recipient nothing', async () => {
    const { send, stored, removeAgent, notified, notifier } = createUseCases();
    const question = await send('lead', 'builder', 'question');
    notifier.notify.mockClear();

    await removeAgent.execute('lead');

    expect(await stored(question)).toMatchObject({
      hold: { state: 'held' },
      question: { state: 'abandoned', cause: 'removed', removed: 'lead' },
    });
    expect(notified()).toEqual([]);
  });

  it('rejects nothing for an agent already removed, even a message still held for it', async () => {
    const { removeAgent, messageRepository, stored } = createUseCases();
    await removeAgent.execute('builder');
    const id = MessageId.generate().value;
    await messageRepository.save(
      Message.fromPrimitives({
        id,
        kind: 'note',
        sender: 'lead',
        recipient: 'builder',
        conversation: id,
        sentAt: now.toISOString(),
        state: 'unread',
        hold: { state: 'held', hook: 'wait', reason: 'Check it.', tellSender: false, hooksRun: [] },
        body: 'Held before the removal.',
      }),
    );

    const again = await removeAgent.execute('builder');

    expect(again).toEqual({ name: 'builder', abandoned: 0, rejected: 0, already_removed: true });
    expect(await stored(id)).toMatchObject({ hold: { state: 'held' } });
  });
});
