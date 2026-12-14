import { describe, expect, it, mock, spyOn } from 'bun:test';
import { MessageMapper } from '@/messaging/application/MessageMapper';
import { NewsService } from '@/messaging/application/NewsService';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import { Message } from '@/messaging/domain/entities/Message';
import {
  InMemoryMessageRepository,
  type MessageRepository,
} from '@/messaging/domain/repositories/MessageRepository';
import { resultLimit } from '@/messaging/domain/services/unreadBatch';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { InProcessNewsSignal } from '@/messaging/infrastructure/adapters/InProcessNewsSignal';
import { FakeFailingMessageRepository } from '@/messaging/tests/fakes/FakeFailingMessageRepository';
import { FakeRecordingMessageRepository } from '@/messaging/tests/fakes/FakeRecordingMessageRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-11T09:30:12.345Z');
const coordinator = AgentName.create('coordinator');
const builder = AgentName.create('builder-1');
const otherBuilder = AgentName.create('builder-2');

const stillOpen = () => new AbortController().signal;

// Each case arranges what a commit changed through the domain and the in-memory store, then
// reports it to the service, as a use case does right after its commit. The real in-process
// signal does no I/O; the notifier is a spy.
const createNews = (messageRepository: MessageRepository = new InMemoryMessageRepository()) => {
  const newsSignal = new InProcessNewsSignal(new FixedClock(now));
  const notifier: Notifier = { notify: mock(), forget: mock() };
  const raise = spyOn(newsSignal, 'raise');
  const news = new NewsService(messageRepository, newsSignal, notifier, new FixedClock(now));
  return { messageRepository, newsSignal, notifier, raise, news };
};

const sent = async (
  messageRepository: MessageRepository,
  { from = coordinator, to = builder, kind = 'note', body = 'Build the parser.' } = {},
): Promise<Message> => {
  const message = Message.send({
    sender: from,
    recipient: to,
    kind: Kind.create(kind),
    ...delivered(Body.create(body)),
    sentAt: now,
    idempotencyKey: Maybe.none(),
  });
  await messageRepository.save(message);
  return message;
};

describe('News', () => {
  it('is told to the recipient of a message sent, once, who counts it as unread', async () => {
    const { messageRepository, notifier, raise, news } = createNews();
    const message = await sent(messageRepository);

    news.afterCommit({ sent: [message] });

    expect(await news.count(builder)).toEqual({ unread: 1, other: 0 });
    expect(await news.count(coordinator)).toEqual({ unread: 0, other: 0 });
    expect(raise).toHaveBeenCalledWith([builder]);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(builder);
  });

  it('is taken once: the message sent comes with its content, now read but still open, and the count drops to 0', async () => {
    const { messageRepository, news } = createNews();
    const message = await sent(messageRepository);
    news.afterCommit({ sent: [message] });

    const taken = await news.take(builder);

    expect(taken.getOrThrow().news).toEqual({
      messages: [
        {
          id: message.id.value,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: message.id.value,
          sent_at: now.toISOString(),
          state: 'read',
          body: 'Build the parser.',
        },
      ],
      abandoned: [],
      held: [],
      unread_left: 0,
    });
    expect(await news.count(builder)).toEqual({ unread: 0, other: 0 });
    expect(await messageRepository.countOpenMessages(builder)).toBe(1);
    expect((await news.take(builder)).isNone()).toBe(true);
  });

  it('is told of a withdrawn question to the agent asked, once, and to its asker never', async () => {
    const { messageRepository, notifier, raise, news } = createNews();
    const question = await sent(messageRepository, { kind: 'question' });
    question.withdrawBy(coordinator);
    await messageRepository.save(question);

    news.afterCommit({ abandoned: [question] });

    expect(await news.count(builder)).toEqual({ unread: 1, other: 1 });
    expect(await news.count(coordinator)).toEqual({ unread: 0, other: 0 });
    expect(raise).toHaveBeenCalledWith([builder]);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(builder);
  });

  it('is taken alone when it is only the abandonment of a question already read, and told once', async () => {
    const { messageRepository, news } = createNews();
    const question = await sent(messageRepository, { kind: 'question' });
    question.readBy(builder, now);
    question.withdrawBy(coordinator);
    await messageRepository.save(question);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(taken).toMatchObject({
      messages: [],
      abandoned: [{ id: question.id.value, question: { state: 'abandoned', cause: 'withdrawn' } }],
      unread_left: 0,
    });
    expect((await news.take(builder)).isNone()).toBe(true);
  });

  it('is nothing for a question reported that is not abandoned', async () => {
    const { messageRepository, notifier, raise, news } = createNews();
    const question = await sent(messageRepository, { kind: 'question' });

    news.afterCommit({ abandoned: [question] });

    expect(raise).not.toHaveBeenCalled();
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('is not told of a revoked token: its agent is raised, so its waits check the token again, and nobody is notified', () => {
    const { notifier, raise, news } = createNews();

    news.afterCommit({ revoked: [builder] });

    expect(raise).toHaveBeenCalledWith([builder]);
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('tells the notifier to forget an agent whose token was revoked, before any later news', () => {
    const { notifier, news } = createNews();
    const calls: string[] = [];
    (notifier.forget as ReturnType<typeof mock>).mockImplementation((agent: AgentName) =>
      calls.push(`forget ${agent.value}`),
    );

    news.afterCommit({ revoked: [builder, otherBuilder] });

    expect(calls).toEqual([`forget ${builder.value}`, `forget ${otherBuilder.value}`]);
  });

  it('forgets a revoked agent before it raises or notifies anyone for the same commit', async () => {
    const { messageRepository, newsSignal, notifier, news } = createNews();
    const order: string[] = [];
    (notifier.forget as ReturnType<typeof mock>).mockImplementation(() => order.push('forget'));
    (notifier.notify as ReturnType<typeof mock>).mockImplementation(() => order.push('notify'));
    spyOn(newsSignal, 'raise').mockImplementation(() => {
      order.push('raise');
    });
    const message = await sent(messageRepository, { to: otherBuilder });

    news.afterCommit({ sent: [message], revoked: [builder] });

    expect(order).toEqual(['forget', 'raise', 'notify']);
  });

  it('forgets every revoked agent when forgetting the first one fails', () => {
    const { notifier, news } = createNews();
    const forgotten: string[] = [];
    (notifier.forget as ReturnType<typeof mock>).mockImplementation((agent: AgentName) => {
      forgotten.push(agent.value);
      if (agent.equals(builder)) {
        throw new Error('broken route');
      }
    });

    news.afterCommit({ revoked: [builder, otherBuilder] });

    expect(forgotten).toEqual([builder.value, otherBuilder.value]);
  });

  it('goes on when the notifier fails to forget, raising and notifying as before', async () => {
    const { messageRepository, notifier, raise, news } = createNews();
    (notifier.forget as ReturnType<typeof mock>).mockImplementation(() => {
      throw new Error('broken route');
    });
    const message = await sent(messageRepository, { to: otherBuilder });

    const telling = () => news.afterCommit({ sent: [message], revoked: [builder] });

    expect(telling).not.toThrow();
    expect(raise).toHaveBeenCalledWith([otherBuilder, builder]);
    expect(notifier.notify).toHaveBeenCalledWith(otherBuilder);
  });

  it('is told to each recipient of a send to several agents', async () => {
    const { messageRepository, notifier, news } = createNews();
    const messages = [
      await sent(messageRepository, { to: builder }),
      await sent(messageRepository, { to: otherBuilder }),
    ];

    news.afterCommit({ sent: messages });

    expect(notifier.notify).toHaveBeenCalledTimes(2);
    expect(notifier.notify).toHaveBeenCalledWith(builder);
    expect(notifier.notify).toHaveBeenCalledWith(otherBuilder);
  });

  it('is told once to an agent of whom one removal abandons two questions', async () => {
    const { messageRepository, notifier, news } = createNews();
    const questions = [
      await sent(messageRepository, { kind: 'question' }),
      await sent(messageRepository, { kind: 'question' }),
    ];
    for (const question of questions) {
      question.abandonOnRemovalOf(coordinator);
      await messageRepository.save(question);
    }

    news.afterCommit({ abandoned: questions, revoked: [coordinator] });

    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(builder);
    expect(await news.count(builder)).toEqual({ unread: 2, other: 2 });
  });

  it('ends the live wait of its recipient, which is not notified, as it is already working', async () => {
    const { messageRepository, newsSignal, notifier, news } = createNews();
    const waiting = newsSignal.next(builder, new Date(now.getTime() + 50_000), stillOpen());
    const message = await sent(messageRepository);

    news.afterCommit({ sent: [message] });

    expect(await waiting).toBe('raised');
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('is taken whole when a question is withdrawn before it was read: one instance read and told', async () => {
    const { messageRepository, news } = createNews();
    const question = await sent(messageRepository, { kind: 'question' });
    question.withdrawBy(coordinator);
    await messageRepository.save(question);
    news.afterCommit({ abandoned: [question] });

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(taken.messages).toMatchObject([{ id: question.id.value, state: 'read' }]);
    expect(taken.abandoned).toMatchObject([
      {
        id: question.id.value,
        state: 'read',
        question: { state: 'abandoned', cause: 'withdrawn' },
      },
    ]);
    expect(taken.unread_left).toBe(0);
    const stored = (await messageRepository.findById(question.id)).getOrThrow().toPrimitives();
    expect(stored).toMatchObject({ state: 'read', abandonmentToldAt: now.toISOString() });
    expect(await news.count(builder)).toEqual({ unread: 0, other: 0 });
  });

  it('is told of a removal to the other agent of each question, once, and the removed agent is raised, never notified', async () => {
    const { messageRepository, notifier, raise, news } = createNews();
    const asked = await sent(messageRepository, {
      from: coordinator,
      to: builder,
      kind: 'question',
    });
    const askedBy = await sent(messageRepository, {
      from: otherBuilder,
      to: coordinator,
      kind: 'question',
    });
    for (const question of [asked, askedBy]) {
      question.abandonOnRemovalOf(coordinator);
      await messageRepository.save(question);
    }

    news.afterCommit({ abandoned: [asked, askedBy], revoked: [coordinator] });

    expect(raise).toHaveBeenCalledWith([builder, otherBuilder, coordinator]);
    expect(notifier.notify).toHaveBeenCalledTimes(2);
    expect(notifier.notify).toHaveBeenCalledWith(builder);
    expect(notifier.notify).toHaveBeenCalledWith(otherBuilder);
    expect(await news.count(builder)).toEqual({ unread: 1, other: 1 });
    expect(await news.count(otherBuilder)).toEqual({ unread: 0, other: 1 });
    expect(await news.count(coordinator)).toEqual({ unread: 1, other: 0 });
  });

  it('raises nobody and notifies nobody when a commit changed nothing', () => {
    const { notifier, raise, news } = createNews();

    news.afterCommit({ sent: [], abandoned: [], revoked: [] });

    expect(raise).not.toHaveBeenCalled();
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('is still told to the next agent when a notification fails, and the failure changes nothing', async () => {
    const { messageRepository, notifier, news } = createNews();
    spyOn(notifier, 'notify').mockImplementation((agent: AgentName) => {
      if (agent.equals(builder)) {
        throw new Error('The wake path is down');
      }
    });
    const messages = [
      await sent(messageRepository, { to: builder }),
      await sent(messageRepository, { to: otherBuilder }),
    ];

    const afterCommit = () => news.afterCommit({ sent: messages });

    expect(afterCommit).not.toThrow();
    expect(notifier.notify).toHaveBeenLastCalledWith(otherBuilder);
  });

  const withdrawnAndNote = async (messageRepository: MessageRepository) => {
    const question = await sent(messageRepository, { kind: 'question' });
    question.withdrawBy(coordinator);
    await messageRepository.save(question);
    await sent(messageRepository);
  };

  it('is counted without being marked: counting twice gives the same', async () => {
    const { messageRepository, news } = createNews();
    await withdrawnAndNote(messageRepository);

    const counts = [await news.count(builder), await news.count(builder)];

    expect(counts).toEqual([
      { unread: 2, other: 1 },
      { unread: 2, other: 1 },
    ]);
  });

  it('is taken whole after a count, which took nothing', async () => {
    const { messageRepository, news } = createNews();
    await withdrawnAndNote(messageRepository);
    await news.count(builder);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect([taken.messages.length, taken.abandoned.length]).toEqual([2, 1]);
  });

  it('is none to take when the agent has none, and taking it changes nothing', async () => {
    const { messageRepository, news } = createNews();
    const message = await sent(messageRepository, { from: builder, to: coordinator });
    const question = await sent(messageRepository, {
      from: builder,
      to: coordinator,
      kind: 'question',
    });
    question.withdrawBy(builder);
    await messageRepository.save(question);
    const before = [message, question].map((stored) => stored.toPrimitives());

    const taken = await news.take(builder);

    expect(taken.isNone()).toBe(true);
    const after = await Promise.all(
      [message, question].map(async (stored) =>
        (await messageRepository.findById(stored.id)).getOrThrow().toPrimitives(),
      ),
    );
    expect(after).toEqual(before);
  });
});

// A note from the coordinator to builder-1 takes 192 characters of result besides its body, its
// comma included. Wait's frame takes 71 of the 50,000 when it tells no abandonment, which leaves
// 49,929; 327 with the summary of builder-1's question below, which leaves 49,673. The result
// itself is 22 characters shorter than its frame allows for three messages: unread_left is 0, not
// 16 digits, each message is read once taken, not unread, and the last one needs no comma.
describe('News taken within the budget', () => {
  const notesOf = async (
    messageRepository: MessageRepository,
    lengths: number[],
    kind = 'note',
  ) => {
    for (const [position, length] of lengths.entries()) {
      await sent(messageRepository, { kind, body: String(position).repeat(length) });
    }
  };

  const abandonedByRemoval = async (messageRepository: MessageRepository) => {
    const question = await sent(messageRepository, {
      from: builder,
      to: otherBuilder,
      kind: 'question',
      body: 'Which lexer?',
    });
    question.abandonOnRemovalOf(otherBuilder);
    await messageRepository.save(question);
  };

  it('is at most 10 messages, oldest first, counting the unread messages left', async () => {
    const { messageRepository, news } = createNews();
    for (const count of Array.from({ length: 12 }, (_, position) => position + 1)) {
      await sent(messageRepository, { body: `Step ${count}.` });
    }

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(taken.messages.map((message) => message.body)).toEqual(
      Array.from({ length: 10 }, (_, position) => `Step ${position + 1}.`),
    );
    expect(taken.unread_left).toBe(2);
  });

  it('takes whole a batch that fills exactly the room the frame leaves in 50,000 characters', async () => {
    const { messageRepository, news } = createNews();
    await notesOf(messageRepository, [16_454, 16_454, 16_445]);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(JSON.stringify(taken).length).toBe(49_978);
    expect(taken.messages).toHaveLength(3);
  });

  it('leaves the last message out when the batch passes the room the frame leaves by one', async () => {
    const { messageRepository, news } = createNews();
    await notesOf(messageRepository, [16_454, 16_454, 16_446]);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(taken.messages).toHaveLength(2);
    expect(taken.unread_left).toBe(1);
  });

  // Acknowledged is 6 characters longer than unread, so each note takes 6 more of the room.
  it('takes whole, acknowledged, a batch of notes that fills exactly the room the frame leaves', async () => {
    const { messageRepository, news } = createNews();
    await notesOf(messageRepository, [16_448, 16_448, 16_439]);

    const taken = (await news.takeAcknowledging(builder)).getOrThrow().news;

    expect(JSON.stringify(taken).length).toBe(49_984);
    expect(taken.messages.map((message) => message.state)).toEqual([
      'acknowledged',
      'acknowledged',
      'acknowledged',
    ]);
  });

  it('keeps within 50,000 characters, acknowledged, the batch that fills the room as unread', async () => {
    const { messageRepository, news } = createNews();
    await notesOf(messageRepository, [16_454, 16_454, 16_455]);

    const taken = (await news.takeAcknowledging(builder)).getOrThrow().news;

    expect(JSON.stringify(taken).length).toBeLessThanOrEqual(50_000);
    expect([taken.messages.length, taken.unread_left]).toEqual([2, 1]);
  });

  // A question and a result stay read, so an acknowledging take sizes them as a plain take does.
  for (const [kind, lengths] of [
    ['question', [16_419, 16_419, 16_410]],
    ['result', [16_452, 16_452, 16_443]],
  ] as const) {
    it(`takes whole, read, a batch of ${kind}s that fills exactly the room when acknowledging`, async () => {
      const { messageRepository, news } = createNews();
      await notesOf(messageRepository, [...lengths], kind);

      const taken = (await news.takeAcknowledging(builder)).getOrThrow().news;

      expect(taken.messages.map((message) => message.state)).toEqual(['read', 'read', 'read']);
    });
  }

  it('leaves the last note out of an acknowledged batch that passes the room by one', async () => {
    const { messageRepository, news } = createNews();
    await notesOf(messageRepository, [16_448, 16_448, 16_440]);

    const taken = (await news.takeAcknowledging(builder)).getOrThrow().news;

    expect([taken.messages.length, taken.unread_left]).toEqual([2, 1]);
  });

  it('counts the abandonments it tells first, and takes whole a batch that fills exactly the room left', async () => {
    const { messageRepository, news } = createNews();
    await abandonedByRemoval(messageRepository);
    await notesOf(messageRepository, [16_369, 16_369, 16_359]);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(JSON.stringify(taken).length).toBe(49_978);
    expect([taken.abandoned.length, taken.messages.length]).toEqual([1, 3]);
  });

  it('leaves the last message out when the abandonments and the batch pass the budget by one', async () => {
    const { messageRepository, news } = createNews();
    await abandonedByRemoval(messageRepository);
    await notesOf(messageRepository, [16_369, 16_369, 16_360]);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect([taken.abandoned.length, taken.messages.length, taken.unread_left]).toEqual([1, 2, 1]);
  });

  it('tells every untold abandonment and still takes one message when they fill the budget', async () => {
    const { messageRepository, news } = createNews();
    for (const count of Array.from({ length: 210 }, (_, position) => position)) {
      const question = await sent(messageRepository, {
        from: builder,
        to: otherBuilder,
        kind: 'question',
        body: `Question ${count}?`,
      });
      question.abandonOnRemovalOf(otherBuilder);
      await messageRepository.save(question);
    }
    await sent(messageRepository);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(taken.abandoned).toHaveLength(210);
    expect(taken.messages.map((message) => message.body)).toEqual(['Build the parser.']);
    expect(await news.count(builder)).toEqual({ unread: 0, other: 0 });
  });
});

describe('News that fails to be marked', () => {
  const failure = new Error('The store is gone');

  const failingNews = () => {
    const messageRepository = new FakeFailingMessageRepository();
    return { ...createNews(messageRepository), messageRepository };
  };

  const abandonedAfterReading = async (messageRepository: MessageRepository) => {
    const question = await sent(messageRepository, { kind: 'question' });
    question.readBy(builder, now);
    question.withdrawBy(coordinator);
    await messageRepository.save(question);
  };

  it('fails the take with the error of the save that marks a message read, so the caller rolls back', async () => {
    const { messageRepository, news } = failingNews();
    await sent(messageRepository);
    messageRepository.failSave(1, failure);

    const taking = news.take(builder);

    await expect(taking).rejects.toBe(failure);
  });

  it('fails the take with the error of the save that tells an abandonment', async () => {
    const { messageRepository, news } = failingNews();
    await abandonedAfterReading(messageRepository);
    messageRepository.failSave(1, failure);

    const taking = news.take(builder);

    await expect(taking).rejects.toBe(failure);
  });

  it('fails the take when its second mark fails to save', async () => {
    const { messageRepository, news } = failingNews();
    await abandonedAfterReading(messageRepository);
    await sent(messageRepository);
    messageRepository.failSave(2, failure);

    const taking = news.take(builder);

    await expect(taking).rejects.toBe(failure);
  });

  it('fails the marking of a batch with the error of its save, so the caller rolls back', async () => {
    const { messageRepository, news } = failingNews();
    const message = await sent(messageRepository);
    messageRepository.failSave(1, failure);

    const marking = news.markRead(builder, [message]);

    await expect(marking).rejects.toBe(failure);
  });
});

// builder-1's own messages that a hook holds, and questions it was asked that their asker
// withdrew: holds and abandonments for one take of builder-1.
describe('Holds taken within the budget', () => {
  const heldMessage = (index: number, reason = 'Loop.') =>
    Message.send({
      sender: builder,
      recipient: coordinator,
      kind: Kind.create('note'),
      ...delivered(Body.create(`Held ${index}.`)),
      initialState: {
        state: 'held',
        hook: HookName.fromPrimitives('loop-guard'),
        reason: Reason.parse(reason).getOrThrow(),
        tellSender: true,
        hooksRun: [HookName.fromPrimitives('loop-guard')],
      },
      sentAt: now,
      idempotencyKey: Maybe.none(),
    });
  const heldFrom = async (messageRepository: MessageRepository, count: number, reason?: string) => {
    const held: Message[] = [];
    for (const index of Array.from({ length: count }, (_, position) => position)) {
      const message = heldMessage(index, reason);
      await messageRepository.save(message);
      held.push(message);
    }
    return held;
  };
  const abandonedTo = async (messageRepository: MessageRepository, count: number) => {
    const questions: Message[] = [];
    for (const index of Array.from({ length: count }, (_, position) => position)) {
      const question = await sent(messageRepository, { kind: 'question', body: `Which ${index}?` });
      question.withdrawBy(coordinator);
      await messageRepository.save(question);
      questions.push(question);
    }
    return questions;
  };
  // How many abandonments leave room for at least `entries` held entries and fewer than
  // `entries + 1`, measured on the result's own text as the service measures it.
  const abandonmentsLeavingRoomFor = (entries: number, sample: Message, held: Message) => {
    const entrySize = JSON.stringify(MessageMapper.toHeldEntry(held, 'held')).length + 1;
    const frameOf = (count: number) =>
      JSON.stringify({
        messages: [],
        abandoned: Array.from({ length: count }, () => MessageMapper.toSummary(sample)),
        held: [],
        unread_left: Number.MAX_SAFE_INTEGER,
      }).length;
    let count = 0;
    while (resultLimit - frameOf(count + 1) >= entries * entrySize) {
      count += 1;
    }
    return count;
  };
  const idsOf = (entries: { id: string }[]) => entries.map(({ id }) => id);

  it('gives the oldest holds that fit in the room the abandonments leave, and the rest at the next take', async () => {
    const { messageRepository, news } = createNews();
    const held = await heldFrom(messageRepository, 4);
    const [sample] = await abandonedTo(messageRepository, 1);
    if (sample === undefined || held[0] === undefined) {
      throw new Error('The test arranges holds and an abandonment.');
    }
    await abandonedTo(messageRepository, abandonmentsLeavingRoomFor(2, sample, held[0]) - 1);

    const first = (await news.take(builder)).getOrThrow().news;
    const second = (await news.take(builder)).getOrThrow().news;

    expect(idsOf(first.held)).toEqual(held.slice(0, 2).map(({ id }) => id.value));
    expect(idsOf(second.held)).toEqual(held.slice(2).map(({ id }) => id.value));
    expect(second.abandoned).toEqual([]);
  });

  it('fills the room the abandonments leave to within one reason character', async () => {
    const { messageRepository, news } = createNews();
    const [sample] = await abandonedTo(messageRepository, 1);
    if (sample === undefined) {
      throw new Error('The test arranges an abandonment.');
    }
    const count = abandonmentsLeavingRoomFor(2, sample, heldMessage(0));
    await abandonedTo(messageRepository, count - 1);
    const room =
      resultLimit -
      JSON.stringify({
        messages: [],
        abandoned: Array.from({ length: count }, () => MessageMapper.toSummary(sample)),
        held: [],
        unread_left: Number.MAX_SAFE_INTEGER,
      }).length;
    const entrySize = (reason: string) =>
      JSON.stringify(MessageMapper.toHeldEntry(heldMessage(0, reason), 'held')).length + 1;
    // The longest reason two of whose entries still fit: one character more and they do not.
    let reason = 'L';
    while (2 * entrySize(`${reason}L`) <= room) {
      reason += 'L';
    }
    const held = await heldFrom(messageRepository, 3, reason);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(room - 2 * entrySize(reason)).toBeLessThan(18);
    expect(idsOf(taken.held)).toEqual(held.slice(0, 2).map(({ id }) => id.value));
  });

  it('still gives one hold when the abandonments leave no room for any', async () => {
    const { messageRepository, news } = createNews();
    const held = await heldFrom(messageRepository, 2);
    const [sample] = await abandonedTo(messageRepository, 1);
    if (sample === undefined || held[0] === undefined) {
      throw new Error('The test arranges holds and an abandonment.');
    }
    const entrySize = JSON.stringify(MessageMapper.toHeldEntry(held[0], 'held')).length + 1;
    const roomAfter = (count: number) =>
      resultLimit -
      JSON.stringify({
        messages: [],
        abandoned: Array.from({ length: count }, () => MessageMapper.toSummary(sample)),
        held: [],
        unread_left: Number.MAX_SAFE_INTEGER,
      }).length;
    let count = 1;
    while (roomAfter(count) >= entrySize) {
      count += 1;
    }
    await abandonedTo(messageRepository, count - 1);
    expect(roomAfter(count)).toBeLessThan(entrySize);

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(idsOf(taken.held)).toEqual([held[0].id.value]);
  });

  it('takes the room of its holds from the unread batch', async () => {
    const withHold = createNews();
    const without = createNews();
    for (const { messageRepository } of [withHold, without]) {
      for (const [position, length] of [16_454, 16_454, 16_345].entries()) {
        await sent(messageRepository, { body: String(position).repeat(length) });
      }
    }
    await heldFrom(withHold.messageRepository, 1);

    const taken = [
      (await without.news.take(builder)).getOrThrow().news,
      (await withHold.news.take(builder)).getOrThrow().news,
    ];

    expect(taken.map(({ messages }) => messages.length)).toEqual([3, 2]);
    expect(taken[1]?.held).toHaveLength(1);
  });

  it('reads at most 300 untold holds per take, and tells exactly those that fit', async () => {
    const messageRepository = new FakeRecordingMessageRepository();
    const { news } = createNews(messageRepository);
    const held = await heldFrom(messageRepository, 301);
    const sizes = held.map(
      (message) => JSON.stringify(MessageMapper.toHeldEntry(message, 'held')).length + 1,
    );
    const room =
      resultLimit -
      JSON.stringify({
        messages: [],
        abandoned: [],
        held: [],
        unread_left: Number.MAX_SAFE_INTEGER,
      }).length;
    const fitting = sizes.filter(
      (_, position) => sizes.slice(0, position + 1).reduce((sum, size) => sum + size, 0) <= room,
    ).length;

    const taken = (await news.take(builder)).getOrThrow().news;

    expect(messageRepository.untoldHoldLimits()).toEqual([300]);
    expect(taken.held).toHaveLength(fitting);
  });
});
