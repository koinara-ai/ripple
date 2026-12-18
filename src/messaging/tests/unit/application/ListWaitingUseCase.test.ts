import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

// The lead sends; a deliver hook holds whatever goes to held-1.
const createUseCases = () => {
  const useCases = inMemoryUseCases({
    agentRepository: new InMemoryAgentRepository(
      ['lead', 'builder', 'held-1'].map((name) =>
        Agent.register(AgentName.create(name), tokenHashOf(name)),
      ),
    ),
    hookSet: hookSetOf([
      { name: 'wait', on: 'deliver', to: 'held-1', decide: 'hold', reason: 'Check it.' },
    ]),
  });
  const send = async (to: string, kind: string, from = 'lead') =>
    (
      await useCases.sendMessage.execute({
        sender: from,
        token: tokenOf(from),
        to: [to],
        kind,
        body: 'Which parser?',
      })
    )[0].id;
  return { ...useCases, send };
};

describe('The operator listing what waits', () => {
  it('lists nothing when nothing waits', async () => {
    const { listWaiting } = createUseCases();

    expect(await listWaiting.execute()).toEqual({ messages: [] });
  });

  it('lists a held message with its hook and reason', async () => {
    const useCases = createUseCases();
    const held = await useCases.send('held-1', 'note');

    const listed = await useCases.listWaiting.execute();

    expect(listed).toEqual({
      messages: [
        expect.objectContaining({
          id: held,
          from: 'lead',
          to: 'held-1',
          kind: 'note',
          state: 'held',
          waits_for: 'release',
          hook: 'wait',
          reason: 'Check it.',
        }),
      ],
    });
  });
  it('lists a pending question', async () => {
    const useCases = createUseCases();
    const asked = await useCases.send('builder', 'question');

    const listed = await useCases.listWaiting.execute();

    expect(listed.messages).toEqual([
      {
        id: asked,
        kind: 'question',
        from: 'lead',
        to: 'builder',
        conversation: asked,
        sent_at: '2026-12-11T09:30:12.345Z',
        state: 'unread',
        question: { state: 'pending' },
        waits_for: 'answer',
      },
    ]);
  });
  it('lists a held question once, as held', async () => {
    const useCases = createUseCases();
    const held = await useCases.send('held-1', 'question');

    const listed = await useCases.listWaiting.execute();

    expect(listed.messages).toEqual([
      expect.objectContaining({ id: held, question: { state: 'pending' }, waits_for: 'release' }),
    ]);
  });

  it('lists both kinds oldest first, and no answered question or plain note', async () => {
    const useCases = createUseCases();
    const asked = await useCases.send('builder', 'question');
    const held = await useCases.send('held-1', 'note');
    await useCases.send('builder', 'note');
    const answered = await useCases.send('lead', 'question', 'builder');
    await useCases.replyToMessage.execute({
      replier: 'lead',
      token: tokenOf('lead'),
      message: answered,
      kind: 'answer',
      body: 'The fast one.',
    });
    const later = await useCases.send('lead', 'question', 'builder');

    const listed = await useCases.listWaiting.execute();

    expect(listed.messages.map(({ id, waits_for }) => [id, waits_for])).toEqual([
      [asked, 'answer'],
      [held, 'release'],
      [later, 'answer'],
    ]);
  });
  it('lists in pages of 100, with a cursor only when another page follows', async () => {
    const useCases = createUseCases();
    const waiting = [];
    for (const _ of Array.from({ length: 101 })) {
      waiting.push(await useCases.send('builder', 'question'));
    }

    const first = await useCases.listWaiting.execute();
    const second = await useCases.listWaiting.execute(first.next_cursor);

    expect(first.messages.map(({ id }) => id)).toEqual(waiting.slice(0, 100));
    expect(first.next_cursor).toBe(waiting[99]);
    expect(second).toEqual({ messages: [expect.objectContaining({ id: waiting[100] })] });
  });
  it('refuses a cursor no message has', async () => {
    const { listWaiting } = createUseCases();

    const listed = listWaiting.execute(MessageId.generate().value);

    await expect(listed).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringMatching(
        /^cursor must be the next_cursor of an earlier page: no message has the id msg_/,
      ),
      details: { argument: 'cursor' },
    });
  });

  it('refuses a malformed cursor, naming it', async () => {
    const { listWaiting } = createUseCases();

    await expect(listWaiting.execute('builder-1')).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'cursor' },
    });
  });
});
