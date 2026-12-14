import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const now = new Date('2026-12-13T10:10:00.000Z');
const lowLoopGuard: HookTable = {
  name: 'loop-guard',
  on: 'deliver',
  decide: 'hold',
  reason: 'Three is a loop.',
  rate: { messages: 3, seconds: 600 },
};

// The lead sends with the hooks given; the operator then decides with the hooks of the moment.
const createUseCases = (tables: HookTable[] = [lowLoopGuard]) => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder', 'reviewer'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const refusalRepository = new InMemoryRefusalRepository();
  const notifier = { notify: mock(), forget: mock() };
  const ports = {
    agentRepository,
    contactRepository: new InMemoryContactRepository(),
    messageRepository,
    refusalRepository,
    notifier,
    clock: new FixedClock(now),
  };
  const useCases = inMemoryUseCases({ ...ports, hookSet: hookSetOf(tables) });
  const send = async (kind = 'note', body = 'Ready for review.', from = 'lead') =>
    (
      await useCases.sendMessage.execute({
        sender: from,
        token: tokenOf(from),
        to: [from === 'lead' ? 'builder' : 'lead'],
        kind,
        body,
      })
    )[0].id;
  const withHooks = (later: HookTable[]) =>
    inMemoryUseCases({ ...ports, hookSet: hookSetOf(later) });
  const stored = async (id: string) =>
    (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();
  const notified = () => notifier.notify.mock.calls.map(([agent]) => (agent as AgentName).value);
  return {
    messageRepository,
    refusalRepository,
    notifier,
    notified,
    send,
    withHooks,
    stored,
    ...useCases,
  };
};

// Three messages under the low loop-guard, then a fourth that it holds.
const heldByLoopGuard = async (
  useCases: ReturnType<typeof createUseCases>,
  kind = 'note',
): Promise<string> => {
  for (const body of ['One.', 'Two.', 'Three.']) {
    await useCases.send('note', body);
  }
  return useCases.send(kind, 'Four.');
};

// A message held by loop-guard, then a change to the pair's contacts, then the release: it is
// delivered only while the sender still reaches the recipient, as a send would judge it (ADR 0042).
describe('The operator releasing a message whose pair may have changed', () => {
  const refusals = (useCases: ReturnType<typeof createUseCases>) =>
    useCases.refusalRepository.countBetween(
      AgentName.create('lead'),
      AgentName.create('builder'),
      new Date(0),
    );
  const sendCode = async (useCases: ReturnType<typeof createUseCases>) =>
    useCases.send('note', 'Probe.').then(
      () => 'delivered',
      (error: { code: string }) => error.code,
    );

  it.each([
    ['nothing changed, the scoped pair intact', [['lead', ['builder', 'reviewer']]], [], 'unread'],
    [
      "the sender's contacts replaced without the recipient",
      [['lead', ['builder']]],
      [['lead', ['reviewer']]],
      'recipient_not_contact',
    ],
    [
      "the recipient's contacts cleared, the sender still scoped",
      [['lead', ['builder', 'reviewer']]],
      [['builder', []]],
      'recipient_not_contact',
    ],
    ['nobody scoped', [], [], 'unread'],
  ] as [string, [string, string[]][], [string, string[]][], string][])(
    'judges a release after %s as a send would',
    async (_change, before, after, expected) => {
      const useCases = createUseCases();
      for (const [agent, contacts] of before) {
        await useCases.setContacts.execute(agent, contacts);
      }
      const held = await heldByLoopGuard(useCases);
      for (const [agent, contacts] of after) {
        await useCases.setContacts.execute(agent, contacts);
      }
      useCases.notifier.notify.mockClear();
      const refusalsBefore = await refusals(useCases);

      const released = await useCases.releaseHeldMessage.execute(held).then(
        ({ state }) => state,
        (error: { code: string }) => error.code,
      );

      expect(released).toBe(expected);
      if (expected === 'unread') {
        return;
      }
      expect(await sendCode(useCases)).toBe(expected);
      expect(await useCases.stored(held)).toMatchObject({ hold: { state: 'held' } });
      expect(useCases.notified()).toEqual([]);
      expect(await refusals(useCases)).toBe(refusalsBefore);
    },
  );
});

// A reply or an answer is judged by its conversation, as `reply` is (ADR 0042): its release is
// not refused when the pair was dropped while it was held.
describe('The operator releasing a message whose pair was dropped', () => {
  it('words the refusal for the operator, with the code a send would give', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('lead', ['builder', 'reviewer']);
    const held = await heldByLoopGuard(useCases);
    await useCases.setContacts.execute('lead', ['reviewer']);

    const refusal = useCases.releaseHeldMessage.execute(held);

    await expect(refusal).rejects.toMatchObject({
      code: 'recipient_not_contact',
      message:
        'lead can no longer send to "builder": the message stays held. Reject it with ripple hold reject.',
    });
  });
});

describe('The operator releasing a held reply whose pair was dropped', () => {
  it.each(['answer', 'note'])(
    'delivers a held %s that replies, as reply would have',
    async (kind) => {
      const useCases = createUseCases([
        { name: 'loop-guard', off: true },
        { name: 'wait', on: 'deliver', to: 'lead', decide: 'hold', reason: 'Check it.' },
      ]);
      await useCases.setContacts.execute('lead', ['builder']);
      const question = await useCases.send('question', 'Which parser?');
      const answer = (
        await useCases.replyToMessage.execute({
          replier: 'builder',
          token: tokenOf('builder'),
          message: question,
          kind,
          body: 'The fast one.',
        })
      ).id;
      await useCases.setContacts.execute('lead', ['reviewer']);

      const released = await useCases.releaseHeldMessage.execute(answer);

      expect(released).toEqual({ id: answer, state: 'unread' });
    },
  );
});

describe('The operator releasing a message a remaining hook would refuse, its pair dropped', () => {
  it('refuses it for reach, which wins over the hook: still held, no refusal recorded', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('lead', ['builder', 'reviewer']);
    const held = await heldByLoopGuard(useCases);
    await useCases.setContacts.execute('lead', ['reviewer']);
    const later = useCases.withHooks([
      lowLoopGuard,
      { name: 'refuser', on: 'deliver', decide: 'refuse', reason: 'Not now.' },
    ]);
    const refusalsBefore = await useCases.refusalRepository.countBetween(
      AgentName.create('lead'),
      AgentName.create('builder'),
      new Date(0),
    );

    const released = await later.releaseHeldMessage.execute(held).then(
      ({ state }) => state,
      (error: { code: string }) => error.code,
    );

    expect(released).toBe('recipient_not_contact');
    expect(await useCases.stored(held)).toMatchObject({ hold: { state: 'held' } });
    expect(
      await useCases.refusalRepository.countBetween(
        AgentName.create('lead'),
        AgentName.create('builder'),
        new Date(0),
      ),
    ).toBe(refusalsBefore);
  });
});

describe('The operator listing held messages', () => {
  it('lists every held message, oldest first, with its hook and reason, in pages of 100', async () => {
    const useCases = createUseCases([
      { name: 'loop-guard', off: true },
      { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Check it.' },
    ]);
    const held = [];
    for (const index of Array.from({ length: 101 }, (_, position) => position)) {
      held.push(await useCases.send('note', `Message ${index}.`));
    }

    const first = await useCases.listHeldMessages.execute();
    const second = await useCases.listHeldMessages.execute(first.next_cursor);

    expect(first.messages).toHaveLength(100);
    expect(first.messages[0]).toMatchObject({
      id: held[0],
      state: 'held',
      hook: 'wait',
      reason: 'Check it.',
    });
    expect(first.next_cursor).toBe(held[99]);
    expect(second).toEqual({ messages: [expect.objectContaining({ id: held[100] })] });
  });

  it('gives no cursor when exactly 100 are held, and none when nothing is', async () => {
    const empty = createUseCases();
    const useCases = createUseCases([
      { name: 'loop-guard', off: true },
      { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Check it.' },
    ]);
    for (const index of Array.from({ length: 100 }, (_, position) => position)) {
      await useCases.send('note', `Message ${index}.`);
    }

    const full = await useCases.listHeldMessages.execute();

    expect(full.messages).toHaveLength(100);
    expect(full).not.toHaveProperty('next_cursor');
    expect(await empty.listHeldMessages.execute()).toEqual({ messages: [] });
  });

  it('goes on after a cursor on a message that is no longer held', async () => {
    const useCases = createUseCases([
      { name: 'loop-guard', off: true },
      { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Check it.' },
    ]);
    const first = await useCases.send('note', 'First.');
    const second = await useCases.send('note', 'Second.');
    await useCases.releaseHeldMessage.execute(first);

    const listed = await useCases.listHeldMessages.execute(first);

    expect(listed.messages.map(({ id }) => id)).toEqual([second]);
  });

  it('refuses a cursor no message has', async () => {
    const { listHeldMessages } = createUseCases();

    const listed = listHeldMessages.execute(MessageId.generate().value);

    await expect(listed).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringMatching(
        /^cursor must be the next_cursor of an earlier page: no message has the id msg_/,
      ),
      details: { argument: 'cursor' },
    });
  });

  it('refuses a malformed cursor', async () => {
    const { listHeldMessages } = createUseCases();

    await expect(listHeldMessages.execute('builder-1')).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'cursor' },
    });
  });
});

describe('The operator releasing a held message', () => {
  it('makes a message held by loop-guard unread, in its place, and announces it to its recipient', async () => {
    const useCases = createUseCases();
    const held = await heldByLoopGuard(useCases);
    useCases.notifier.notify.mockClear();

    const decided = await useCases.releaseHeldMessage.execute(held);

    expect(decided).toEqual({ id: held, state: 'unread' });
    expect(await useCases.stored(held)).toMatchObject({
      state: 'unread',
      hold: { state: 'released' },
    });
    expect(useCases.notified()).toEqual(['builder']);
  });

  it('rejects a message a later deliver hook refuses, tells its sender and writes no refusal record', async () => {
    const useCases = createUseCases();
    const held = await heldByLoopGuard(useCases);
    useCases.notifier.notify.mockClear();
    const { releaseHeldMessage } = useCases.withHooks([
      lowLoopGuard,
      { name: 'scan', on: 'deliver', decide: 'refuse', reason: 'Injection.' },
    ]);

    const decided = await releaseHeldMessage.execute(held);

    expect(decided).toEqual({ id: held, state: 'rejected', hook: 'scan', reason: 'Injection.' });
    expect(await useCases.stored(held)).toMatchObject({
      hold: { state: 'rejected', hooksRun: ['loop-guard', 'scan'] },
    });
    expect(useCases.notified()).toEqual(['lead']);
    expect(
      await useCases.refusalRepository.countBetween(
        AgentName.create('lead'),
        AgentName.create('builder'),
        now,
      ),
    ).toBe(0);
  });

  it('holds again with a later deliver hook, telling the sender once more, and a second release skips both hooks', async () => {
    const useCases = createUseCases();
    const held = await heldByLoopGuard(useCases);
    await useCases.waitForNews.execute(
      { waiter: 'lead', token: tokenOf('lead'), timeoutSeconds: 0 },
      new AbortController().signal,
    );
    const later = useCases.withHooks([
      lowLoopGuard,
      { name: 'review', on: 'deliver', decide: 'hold', reason: 'Review it.', tell_sender: true },
    ]);

    const again = await later.releaseHeldMessage.execute(held);
    const told = await later.waitForNews.execute(
      { waiter: 'lead', token: tokenOf('lead'), timeoutSeconds: 0 },
      new AbortController().signal,
    );
    const released = await later.releaseHeldMessage.execute(held);

    expect(again).toEqual({ id: held, state: 'held', hook: 'review', reason: 'Review it.' });
    expect(told.held).toEqual([
      expect.objectContaining({ id: held, state: 'held', hook: 'review', reason: 'Review it.' }),
    ]);
    expect(released).toEqual({ id: held, state: 'unread' });
    expect(await useCases.stored(held)).toMatchObject({
      hold: { state: 'released', hooksRun: ['loop-guard', 'review'] },
    });
  });

  it('runs the remaining hooks in the current chain order, never the holder nor one already run', async () => {
    const useCases = createUseCases([
      { name: 'loop-guard', off: true },
      { name: 'first', on: 'deliver', decide: 'accept', from: 'nobody' },
      { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Wait.' },
    ]);
    const held = await useCases.send();
    const { releaseHeldMessage } = useCases.withHooks([
      { name: 'loop-guard', off: true },
      { name: 'first', on: 'deliver', decide: 'refuse', reason: 'Would refuse.' },
      { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Wait.' },
      { name: 'later', on: 'deliver', decide: 'accept', from: 'nobody' },
      { name: 'last', on: 'deliver', decide: 'accept', from: 'nobody' },
    ]);

    const decided = await releaseHeldMessage.execute(held);

    expect(decided).toEqual({ id: held, state: 'unread' });
    expect((await useCases.stored(held)).hold?.hooksRun).toEqual([
      'first',
      'wait',
      'later',
      'last',
    ]);
  });

  it('settles a pending question with a released answer', async () => {
    const useCases = createUseCases([
      { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
    ]);
    const question = await useCases.send('question', 'Which parser?');
    const answer = (
      await useCases.replyToMessage.execute({
        replier: 'builder',
        token: tokenOf('builder'),
        message: question,
        kind: 'answer',
        body: 'The fast one.',
      })
    ).id;

    await useCases.releaseHeldMessage.execute(answer);

    expect((await useCases.stored(question)).question).toEqual({ state: 'answered', answer });
  });

  it('delivers an answer released after its question was withdrawn as a reply that settles nothing', async () => {
    const useCases = createUseCases([
      { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
    ]);
    const question = await useCases.send('question', 'Which parser?');
    const answer = (
      await useCases.replyToMessage.execute({
        replier: 'builder',
        token: tokenOf('builder'),
        message: question,
        kind: 'answer',
        body: 'The fast one.',
      })
    ).id;
    await useCases.withdrawQuestion.execute('lead', tokenOf('lead'), question);

    await useCases.releaseHeldMessage.execute(answer);

    expect((await useCases.stored(question)).question).toEqual({
      state: 'abandoned',
      cause: 'withdrawn',
    });
    expect(await useCases.stored(answer)).toMatchObject({
      state: 'unread',
      hold: { state: 'released' },
    });
  });

  it('delivers a question no longer pending unread, its question abandoned', async () => {
    const useCases = createUseCases();
    const question = await heldByLoopGuard(useCases, 'question');
    await useCases.withdrawQuestion.execute('lead', tokenOf('lead'), question);

    await useCases.releaseHeldMessage.execute(question);

    expect(await useCases.stored(question)).toMatchObject({
      state: 'unread',
      question: { state: 'abandoned', cause: 'withdrawn' },
    });
  });
});

describe('A held answer a later deliver hook refuses on its release', () => {
  it('frees its question for another answer', async () => {
    const review: HookTable = {
      name: 'review',
      on: 'deliver',
      kind: 'answer',
      decide: 'hold',
      reason: 'Check it.',
    };
    const useCases = createUseCases([review]);
    const question = await useCases.send('question', 'Which parser?');
    const answer = (
      await useCases.replyToMessage.execute({
        replier: 'builder',
        token: tokenOf('builder'),
        message: question,
        kind: 'answer',
        body: 'The fast one.',
      })
    ).id;

    await useCases
      .withHooks([review, { name: 'block', on: 'deliver', decide: 'refuse', reason: 'No.' }])
      .releaseHeldMessage.execute(answer);

    expect(await useCases.stored(question)).not.toHaveProperty('heldAnswer');
    expect((await useCases.listQuestions.execute('builder')).owed.map(({ id }) => id)).toEqual([
      question,
    ]);
  });
});

describe('The operator rejecting a held message', () => {
  it('rejects a held message for good', async () => {
    const useCases = createUseCases();
    const held = await heldByLoopGuard(useCases);
    const hooksRun = (await useCases.stored(held)).hold?.hooksRun;

    const decided = await useCases.rejectHeldMessage.execute(held);

    expect(decided).toEqual({ id: held, state: 'rejected' });
    expect(await useCases.stored(held)).toMatchObject({ hold: { state: 'rejected', hooksRun } });
  });

  it('abandons a held question as rejected and tells its asker through its abandonment', async () => {
    const useCases = createUseCases();
    const question = await heldByLoopGuard(useCases, 'question');
    useCases.notifier.notify.mockClear();

    await useCases.rejectHeldMessage.execute(question);
    const news = await useCases.waitForNews.execute(
      { waiter: 'lead', token: tokenOf('lead'), timeoutSeconds: 0 },
      new AbortController().signal,
    );

    expect(useCases.notified()).toEqual(['lead']);
    expect(news.abandoned).toEqual([
      expect.objectContaining({
        id: question,
        question: { state: 'abandoned', cause: 'rejected' },
      }),
    ]);
  });

  it('keeps the cause of a held question its asker withdrew before the rejection', async () => {
    const useCases = createUseCases();
    const question = await heldByLoopGuard(useCases, 'question');
    await useCases.withdrawQuestion.execute('lead', tokenOf('lead'), question);

    await useCases.rejectHeldMessage.execute(question);

    expect((await useCases.stored(question)).question).toEqual({
      state: 'abandoned',
      cause: 'withdrawn',
    });
  });

  it('frees a question whose answer it rejects for another answer, and tells the replier', async () => {
    const useCases = createUseCases([
      { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
    ]);
    const question = await useCases.send('question', 'Which parser?');
    const answer = (
      await useCases.replyToMessage.execute({
        replier: 'builder',
        token: tokenOf('builder'),
        message: question,
        kind: 'answer',
        body: 'The fast one.',
      })
    ).id;
    await useCases.waitForNews.execute(
      { waiter: 'builder', token: tokenOf('builder'), timeoutSeconds: 0 },
      new AbortController().signal,
    );

    await useCases.rejectHeldMessage.execute(answer);
    const news = await useCases.waitForNews.execute(
      { waiter: 'builder', token: tokenOf('builder'), timeoutSeconds: 0 },
      new AbortController().signal,
    );

    expect(await useCases.stored(question)).not.toHaveProperty('heldAnswer');
    expect(news.held).toEqual([expect.objectContaining({ id: answer, state: 'rejected' })]);
    expect((await useCases.listQuestions.execute('builder')).owed.map(({ id }) => id)).toEqual([
      question,
    ]);
  });
});

describe('The operator deciding a message that cannot be decided', () => {
  const decisions = ['releaseHeldMessage', 'rejectHeldMessage'] as const;

  it.each(decisions)('refuses %s of a malformed id and of an unknown one', async (decision) => {
    const useCases = createUseCases();

    await expect(useCases[decision].execute('builder-1')).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'id' },
    });
    const unknown = MessageId.generate().value;
    await expect(useCases[decision].execute(unknown)).rejects.toMatchObject({
      code: 'message_unknown',
      details: { id: unknown },
    });
  });

  it.each(decisions)('refuses %s of a message not held, in every other state', async (decision) => {
    const useCases = createUseCases();
    const unread = await useCases.send('note', 'Unread.');
    const read = await useCases.send('note', 'Read.');
    await useCases.readMessages.execute('builder', tokenOf('builder'), [read]);
    const acknowledged = await useCases.send('note', 'Acknowledged.');
    await useCases.acknowledgeMessages.execute('builder', tokenOf('builder'), [acknowledged]);
    const released = await heldByLoopGuard(useCases);
    await useCases.releaseHeldMessage.execute(released);
    const rejected = await useCases.send('note', 'Rejected.');
    await useCases.rejectHeldMessage.execute(rejected);

    for (const id of [unread, read, acknowledged, released, rejected]) {
      const before = await useCases.stored(id);
      await expect(useCases[decision].execute(id)).rejects.toMatchObject({
        code: 'message_not_held',
        message: `${id} is not held. ripple hold list shows the held messages.`,
      });
      expect(await useCases.stored(id)).toEqual(before);
    }
  });
});

describe('The operator inspecting a message that was held', () => {
  it('shows its trust mark, the hook and reason of its hold, and the sender copy beside it', async () => {
    const useCases = createUseCases();
    const held = await heldByLoopGuard(useCases);
    const message = (
      await useCases.messageRepository.findById(MessageId.create(held, 'id'))
    ).getOrThrow();
    await useCases.messageRepository.save(
      Message.fromPrimitives({
        ...message.toPrimitives(),
        trust: 'untrusted',
        body: '[data] Four.',
        senderBody: 'Four.',
      }),
    );

    const shown = await useCases.showMessage.execute(held);

    expect(shown).toMatchObject({
      message: { state: 'held', trust: 'untrusted', body: '[data] Four.' },
      hook: 'loop-guard',
      reason: 'Three is a loop.',
      sender_body: 'Four.',
    });
  });

  it('shows no hook, reason or sender copy of a message never held', async () => {
    const useCases = createUseCases();
    const sent = await useCases.send();

    const shown = await useCases.showMessage.execute(sent);

    expect(Object.keys(shown).toSorted()).toEqual(['message']);
  });
});

describe('A held question released after it stopped being pending', () => {
  it.each([
    [
      'withdrawn',
      (useCases: ReturnType<typeof createUseCases>, question: string) =>
        useCases.withdrawQuestion.execute('lead', tokenOf('lead'), question),
    ],
    [
      'abandoned by its sender removal',
      (useCases: ReturnType<typeof createUseCases>) => useCases.removeAgent.execute('lead'),
    ],
  ])('arrives unread once %s, its abandonment not told apart', async (_, abandon) => {
    const useCases = createUseCases();
    const question = await heldByLoopGuard(useCases, 'question');
    await abandon(useCases, question);

    await useCases.releaseHeldMessage.execute(question);
    const count = await useCases.countNews.execute('builder');
    const news = await useCases.waitForNews.execute(
      { waiter: 'builder', token: tokenOf('builder'), timeoutSeconds: 0 },
      new AbortController().signal,
    );

    expect(count.other).toBe(0);
    expect(news.messages.map(({ id }) => id)).toContain(question);
    expect(news.abandoned).toEqual([]);
  });
});

describe('A release that runs a rate hook', () => {
  it('leaves the released message out of the count, as for a message not stored yet', async () => {
    const useCases = createUseCases([
      { name: 'loop-guard', off: true },
      { name: 'questions', on: 'deliver', kind: 'question', decide: 'hold', reason: 'Check.' },
      {
        name: 'burst',
        on: 'deliver',
        decide: 'refuse',
        reason: 'Too many.',
        rate: { messages: 2, seconds: 600 },
      },
    ]);
    await useCases.send('note', 'Before.');
    const question = await useCases.send('question', 'Which parser?');

    const decided = await useCases.releaseHeldMessage.execute(question);

    expect(decided).toEqual({ id: question, state: 'unread' });
  });

  it('still counts the other messages and refusal records of the pair, which reach the rate', async () => {
    const useCases = createUseCases([
      { name: 'loop-guard', off: true },
      { name: 'questions', on: 'deliver', kind: 'question', decide: 'hold', reason: 'Check.' },
      {
        name: 'burst',
        on: 'deliver',
        decide: 'refuse',
        reason: 'Too many.',
        rate: { messages: 2, seconds: 600 },
      },
    ]);
    await useCases.send('note', 'One.');
    const question = await useCases.send('question', 'Which parser?');
    // One and the held question make two: burst refuses Two, and its refusal record counts.
    await expect(useCases.send('note', 'Two.')).rejects.toMatchObject({ code: 'message_refused' });

    const decided = await useCases.releaseHeldMessage.execute(question);

    expect(decided).toMatchObject({ id: question, state: 'rejected', hook: 'burst' });
  });
});

describe('A release whose message stands at the edge of the rate window', () => {
  const sentAt = new Date('2026-12-13T10:00:00.000Z');
  const later = (seconds: number) => new Date(sentAt.getTime() + seconds * 1000);
  const tables: HookTable[] = [
    { name: 'loop-guard', off: true },
    { name: 'questions', on: 'deliver', kind: 'question', decide: 'hold', reason: 'Check.' },
    {
      name: 'burst',
      on: 'deliver',
      kind: 'question',
      decide: 'refuse',
      reason: 'Too many.',
      rate: { messages: 2, seconds: 600 },
    },
  ];
  // The question held at sentAt, then notes of the pair and the release at another time.
  const releasedAt = async (seconds: number, notes: number) => {
    const ports = {
      agentRepository: new InMemoryAgentRepository(
        ['lead', 'builder'].map((name) =>
          Agent.register(AgentName.create(name), tokenHashOf(name)),
        ),
      ),
      messageRepository: new InMemoryMessageRepository(),
      refusalRepository: new InMemoryRefusalRepository(),
      hookSet: hookSetOf(tables),
    };
    const at = (date: Date) => inMemoryUseCases({ ...ports, clock: new FixedClock(date) });
    const send = (date: Date, kind: string, body: string) =>
      at(date).sendMessage.execute({
        sender: 'lead',
        token: tokenOf('lead'),
        to: ['builder'],
        kind,
        body,
      });
    const [question] = await send(sentAt, 'question', 'Which parser?');
    for (const index of Array.from({ length: notes }, (_, position) => position)) {
      await send(later(seconds), 'note', `Note ${index}.`);
    }
    return at(later(seconds)).releaseHeldMessage.execute(question.id);
  };

  it('counts every other message of the pair when the released one was sent before the window', async () => {
    expect(await releasedAt(601, 2)).toMatchObject({ state: 'rejected', hook: 'burst' });
  });

  it('leaves the released message out when it was sent exactly at the start of the window', async () => {
    expect(await releasedAt(600, 1)).toMatchObject({ state: 'unread' });
  });
});
