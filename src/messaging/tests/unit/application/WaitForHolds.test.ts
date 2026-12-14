import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { leftUnchanged } from '@/messaging/tests/unit/domain/delivered';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const now = new Date('2026-12-13T10:10:00.000Z');

const holding = (extra: Partial<HookTable> = {}): HookTable[] => [
  { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Check it.', ...extra },
];

const createUseCases = (tables: HookTable[] = holding()) => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder'].map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
  );
  const messageRepository = new InMemoryMessageRepository();
  const notifier = { notify: mock(), forget: mock() };
  const useCases = inMemoryUseCases({
    agentRepository,
    messageRepository,
    notifier,
    clock: new FixedClock(now),
    hookSet: hookSetOf(tables),
  });
  const send = async (kind = 'note', body = 'Ready for review.') =>
    (
      await useCases.sendMessage.execute({
        sender: 'lead',
        token: tokenOf('lead'),
        to: ['builder'],
        kind,
        body,
      })
    )[0].id;
  const wait = (waiter = 'lead') =>
    useCases.waitForNews.execute(
      { waiter, token: tokenOf(waiter), timeoutSeconds: 0 },
      new AbortController().signal,
    );
  const decide = async (id: string, decision: 'reject' | 'release') => {
    const message = (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow();
    if (decision === 'release') {
      message.release([], leftUnchanged);
    } else {
      message.reject([]);
    }
    await messageRepository.save(message);
  };
  return { agentRepository, messageRepository, notifier, send, wait, decide, ...useCases };
};

describe('Waiting for the holds of the messages it sent', () => {
  it('tells a sender each hold once, with its hook and reason when tell_sender allows', async () => {
    const { send, wait } = createUseCases(holding({ tell_sender: true }));
    const held = await send();

    const first = await wait();
    const second = await wait();

    expect(first.held).toEqual([
      expect.objectContaining({ id: held, state: 'held', hook: 'wait', reason: 'Check it.' }),
    ]);
    expect(second.held).toEqual([]);
  });

  it('leaves out the hook and reason when tell_sender does not allow them', async () => {
    const { send, wait } = createUseCases();
    await send();

    const [entry] = (await wait()).held;

    expect(entry).toMatchObject({ state: 'held' });
    expect(entry).not.toHaveProperty('hook');
    expect(entry).not.toHaveProperty('reason');
  });

  it('tells a hold and its rejection, both untold, in one rejected entry', async () => {
    const { send, wait, decide } = createUseCases();
    const held = await send();
    await decide(held, 'reject');

    const first = await wait();
    const second = await wait();

    expect(first.held).toEqual([expect.objectContaining({ id: held, state: 'rejected' })]);
    expect(second.held).toEqual([]);
  });

  it('tells a rejection after its told hold in one rejected entry', async () => {
    const { send, wait, decide } = createUseCases();
    const held = await send();
    await wait();
    await decide(held, 'reject');

    const { held: entries } = await wait();

    expect(entries).toEqual([expect.objectContaining({ id: held, state: 'rejected' })]);
  });

  it('tells a rejected question through its abandonment alone', async () => {
    const { send, wait, decide, messageRepository } = createUseCases();
    const question = await send('question', 'Which parser?');
    await decide(question, 'reject');

    const news = await wait();
    const after = await wait();

    expect(news.abandoned).toEqual([
      expect.objectContaining({
        id: question,
        question: { state: 'abandoned', cause: 'rejected' },
      }),
    ]);
    expect(news.held).toEqual([]);
    expect(after.abandoned).toEqual([]);
    expect(after.held).toEqual([]);
    expect(
      (await messageRepository.findById(MessageId.create(question, 'id')))
        .getOrThrow()
        .toPrimitives().hold,
    ).toMatchObject({ heldToldAt: now.toISOString(), rejectionToldAt: now.toISOString() });
  });

  it('tells nothing more of a question withdrawn before its rejection', async () => {
    const { send, wait, decide, withdrawQuestion } = createUseCases();
    const question = await send('question', 'Which parser?');
    await wait();
    await withdrawQuestion.execute('lead', tokenOf('lead'), question);
    await decide(question, 'reject');

    const news = await wait();

    expect(news.held).toEqual([]);
    expect(news.abandoned).toEqual([]);
  });

  it('gives at least one hold even when the abandonments leave no room, and the rest at the next wait', async () => {
    const { send, wait } = createUseCases();
    const bulky = 'x'.repeat(19_000);
    const ids = [await send('note', bulky), await send('note', bulky), await send('note', bulky)];

    const first = await wait();
    const second = await wait();

    expect(first.held.length).toBeGreaterThanOrEqual(1);
    expect([...first.held, ...second.held].map(({ id }) => id)).toEqual(ids);
  });

  it('gives empty held and abandoned lists with no news', async () => {
    const { wait } = createUseCases([]);

    const news = await wait();

    expect(news).toEqual({ messages: [], abandoned: [], held: [], unread_left: 0 });
    expect(Object.keys(news)).toEqual(['messages', 'abandoned', 'held', 'unread_left']);
  });

  it('counts an untold hold as other news, and a hold with its rejection once', async () => {
    const { send, decide, countNews } = createUseCases();
    const held = await send();

    const beforeRejection = await countNews.execute('lead');
    await decide(held, 'reject');
    const afterRejection = await countNews.execute('lead');

    expect(beforeRejection).toEqual({ unread: 0, other: 1 });
    expect(afterRejection).toEqual({ unread: 0, other: 1 });
  });

  it('counts a rejected question once, through its abandonment', async () => {
    const { send, decide, countNews } = createUseCases();
    const question = await send('question', 'Which parser?');
    await decide(question, 'reject');

    expect(await countNews.execute('lead')).toEqual({ unread: 0, other: 1 });
  });

  it('wakes an idle sender for its hold, with other news in its count, and not the recipient', async () => {
    const { send, notifier, countNews } = createUseCases();

    await send();

    expect(notifier.notify.mock.calls.map(([agent]) => (agent as AgentName).value)).toEqual([
      'lead',
    ]);
    expect((await countNews.execute('lead')).other).toBeGreaterThan(0);
  });
});

describe('One message across the lists of one wait', () => {
  // The lead's question to the builder is held, then released before the lead is told of the
  // hold, and the builder's removal abandons it: news for the lead, as an abandonment and a hold.
  const releasedThenAbandoned = async () => {
    const useCases = createUseCases(holding({ kind: 'question' }));
    const question = await useCases.send('question', 'Which parser?');
    await useCases.decide(question, 'release');
    await useCases.removeAgent.execute('builder');
    return { ...useCases, question };
  };

  it('tells a released question abandoned meanwhile as an abandonment and a hold, once each, through one instance', async () => {
    const { question, wait, countNews } = await releasedThenAbandoned();

    const count = await countNews.execute('lead');
    const first = await wait();
    const second = await wait();

    expect(count).toEqual({ unread: 0, other: 2 });
    expect(first.abandoned.map(({ id }) => id)).toEqual([question]);
    expect(first.held).toEqual([expect.objectContaining({ id: question, state: 'held' })]);
    expect(second.abandoned).toEqual([]);
    expect(second.held).toEqual([]);
  });

  it('tells a question abandoned before it was read once, as a message and an abandonment', async () => {
    const { send, wait, withdrawQuestion, countNews } = createUseCases([]);
    const question = await send('question', 'Which parser?');
    await withdrawQuestion.execute('lead', tokenOf('lead'), question);
    const count = await countNews.execute('builder');

    const first = await wait('builder');
    const second = await wait('builder');

    expect(count).toEqual({ unread: 1, other: 1 });
    expect(first.messages.map(({ id }) => id)).toEqual([question]);
    expect(first.abandoned.map(({ id }) => id)).toEqual([question]);
    expect(second.messages).toEqual([]);
    expect(second.abandoned).toEqual([]);
  });

  it('tells each of an unread message, an abandonment and a hold once when they come together', async () => {
    const { send, wait, removeAgent, countNews, agentRepository, messageRepository } =
      createUseCases(holding({ to: 'builder' }));
    await agentRepository.save(
      Agent.register(AgentName.create('reviewer'), tokenHashOf('reviewer')),
    );
    const reviewer = inMemoryUseCases({
      agentRepository,
      messageRepository,
      clock: new FixedClock(now),
    });
    const note = (
      await reviewer.sendMessage.execute({
        sender: 'reviewer',
        token: tokenOf('reviewer'),
        to: ['lead'],
        kind: 'note',
        body: 'Read me.',
      })
    )[0].id;
    const [question] = await reviewer.sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['reviewer'],
      kind: 'question',
      body: 'Which file?',
    });
    await removeAgent.execute('reviewer');
    const held = await send();

    const count = await countNews.execute('lead');
    const first = await wait();
    const second = await wait();

    expect(count).toEqual({ unread: 1, other: 2 });
    expect(
      [first.messages, first.abandoned, first.held].map((list) => list.map(({ id }) => id)),
    ).toEqual([[note], [question.id], [held]]);
    expect([second.messages, second.abandoned, second.held]).toEqual([[], [], []]);
  });
});

describe('A sender with more untold holds than one wait reads', () => {
  it('reads at most 300 of them per wait, and tells the rest at the next waits, each once', async () => {
    const { send, wait, countNews } = createUseCases();
    const held = [];
    for (const index of Array.from({ length: 301 }, (_, position) => position)) {
      held.push(await send('note', `Held ${index}.`));
    }

    const count = await countNews.execute('lead');
    const told = [];
    for (let calls = 0; calls < 10 && told.length < held.length; calls += 1) {
      const news = await wait();
      expect(news.held.length).toBeLessThanOrEqual(300);
      told.push(...news.held.map(({ id }) => id));
    }

    expect(count).toEqual({ unread: 0, other: 301 });
    expect(told).toEqual(held);
  });
});

// The invariant of the told marks (Message): each fact, an abandonment, a hold or a rejection, is
// told once to the agent it is news for, through one instance per take, and the count of other news
// is the number of entries the take returns. A rejected question tells its hold and rejection
// through its abandonment (ADR 0025).
type Decision = 'held' | 'released' | 'rejected';
type Abandonment = 'pending' | 'withdrawn' | 'recipient removed';
type Entries = { abandoned: string[]; held: string[] };

const factsTable: [Decision, Abandonment, boolean, Entries][] = [
  ['held', 'pending', false, { abandoned: [], held: ['held'] }],
  ['held', 'pending', true, { abandoned: [], held: [] }],
  ['released', 'pending', false, { abandoned: [], held: ['held'] }],
  ['released', 'pending', true, { abandoned: [], held: [] }],
  ['rejected', 'pending', false, { abandoned: ['rejected'], held: [] }],
  ['rejected', 'pending', true, { abandoned: ['rejected'], held: [] }],
  ['held', 'withdrawn', false, { abandoned: [], held: ['held'] }],
  ['held', 'withdrawn', true, { abandoned: [], held: [] }],
  ['released', 'withdrawn', false, { abandoned: [], held: ['held'] }],
  ['released', 'withdrawn', true, { abandoned: [], held: [] }],
  ['rejected', 'withdrawn', false, { abandoned: [], held: [] }],
  ['rejected', 'withdrawn', true, { abandoned: [], held: [] }],
  ['held', 'recipient removed', false, { abandoned: ['removed'], held: [] }],
  ['held', 'recipient removed', true, { abandoned: ['removed'], held: [] }],
  ['released', 'recipient removed', false, { abandoned: ['removed'], held: ['held'] }],
  ['released', 'recipient removed', true, { abandoned: ['removed'], held: [] }],
  ['rejected', 'recipient removed', false, { abandoned: ['rejected'], held: [] }],
  ['rejected', 'recipient removed', true, { abandoned: ['rejected'], held: [] }],
];

describe('The facts of a held question told to its asker', () => {
  it.each(factsTable)(
    'a question %s, %s, its hold told before: %p',
    async (decision, abandonment, toldBefore, expected) => {
      const useCases = createUseCases(holding({ kind: 'question' }));
      const question = await useCases.send('question', 'Which parser?');
      if (toldBefore) {
        await useCases.wait();
      }
      if (abandonment === 'withdrawn') {
        await useCases.withdrawQuestion.execute('lead', tokenOf('lead'), question);
      }
      if (decision === 'released') {
        await useCases.releaseHeldMessage.execute(question);
      }
      if (decision === 'rejected') {
        await useCases.rejectHeldMessage.execute(question);
      }
      if (abandonment === 'recipient removed') {
        await useCases.removeAgent.execute('builder');
      }

      const count = await useCases.countNews.execute('lead');
      const first = await useCases.wait();
      const second = await useCases.wait();

      expect({
        abandoned: first.abandoned.map((entry) => String(entry.question?.cause)),
        held: first.held.map((entry) => entry.state),
      }).toEqual(expected);
      expect(count.other).toBe(expected.abandoned.length + expected.held.length);
      expect([...first.abandoned, ...first.held].every(({ id }) => id === question)).toBe(true);
      expect([second.abandoned, second.held]).toEqual([[], []]);
    },
  );

  it.each([
    ['held', false, ['held']],
    ['held', true, []],
    ['rejected', false, ['rejected']],
    ['rejected', true, ['rejected']],
  ] as const)(
    'a note %s, its hold told before %p, tells %p',
    async (decision, toldBefore, held) => {
      const useCases = createUseCases();
      const note = await useCases.send();
      if (toldBefore) {
        await useCases.wait();
      }
      if (decision === 'rejected') {
        await useCases.rejectHeldMessage.execute(note);
      }

      const count = await useCases.countNews.execute('lead');
      const first = await useCases.wait();
      const second = await useCases.wait();

      expect(first.held.map(({ state }) => state)).toEqual([...held]);
      expect(count.other).toBe(held.length);
      expect(second.held).toEqual([]);
    },
  );

  it.each(['held', 'released', 'rejected'] as const)(
    'a question %s whose asker was removed tells its recipient nothing apart',
    async (decision) => {
      const useCases = createUseCases(holding({ kind: 'question' }));
      const question = await useCases.send('question', 'Which parser?');
      await useCases.removeAgent.execute('lead');
      if (decision === 'released') {
        await useCases.releaseHeldMessage.execute(question);
      }
      if (decision === 'rejected') {
        await useCases.rejectHeldMessage.execute(question);
      }

      const count = await useCases.countNews.execute('builder');
      const first = await useCases.wait('builder');
      const second = await useCases.wait('builder');

      const delivered = decision === 'released' ? [question] : [];
      expect(count).toEqual({ unread: delivered.length, other: 0 });
      expect(first.messages.map(({ id }) => id)).toEqual(delivered);
      expect([first.abandoned, first.held]).toEqual([[], []]);
      expect([second.messages, second.abandoned, second.held]).toEqual([[], [], []]);
    },
  );
});
