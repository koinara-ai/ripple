import { describe, expect, it } from 'bun:test';
import {
  Message,
  type MessageContent,
  type MessagePrimitives,
} from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { delivered, leftUnchanged } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';

const sentAt = new Date('2026-12-11T09:30:12.345Z');
const readAt = new Date('2026-12-11T09:31:00.000Z');
const later = new Date('2026-12-11T09:40:00.000Z');

const sendFromCoordinator = (kind: string, idempotencyKey = Maybe.none<IdempotencyKey>()) =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create('builder-1'),
    kind: Kind.createForFirstMessage(kind),
    ...delivered(Body.create('Build the parser.')),
    sentAt,
    idempotencyKey,
  });

const replyOf = (replier: string, kind: string) => ({
  replier: AgentName.create(replier),
  kind: Kind.create(kind),
  ...delivered(Body.create('A reply.')),
  sentAt: readAt,
  idempotencyKey: Maybe.none<IdempotencyKey>(),
});

// Whether a message under a key already used repeats the first one, or the refusal it gets.
const judgeRepeat = (earlier: Message, content: MessageContent) => {
  try {
    earlier.checkRepeatedBy(content);
    return 'repeated';
  } catch (error) {
    return error;
  }
};

describe('Message', () => {
  it('is sent unread as the first message of a conversation named after it', () => {
    const message = sendFromCoordinator('note');

    const primitives = message.toPrimitives();

    expect(primitives).toEqual({
      id: message.id.toPrimitives(),
      kind: 'note',
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: message.id.toPrimitives(),
      sentAt: '2026-12-11T09:30:12.345Z',
      state: 'unread',
      body: 'Build the parser.',
    });
  });

  it('starts pending when it is a question', () => {
    const message = sendFromCoordinator('question');

    const primitives = message.toPrimitives();

    expect(primitives.question).toEqual({ state: 'pending' });
  });

  it('keeps the idempotency key its sender gave it', () => {
    const message = sendFromCoordinator('result', Maybe.some(IdempotencyKey.create('task-42')));

    const primitives = message.toPrimitives();

    expect(primitives.idempotencyKey).toBe('task-42');
  });

  it('refuses to be sent to its own sender', () => {
    const builder = AgentName.create('builder-1');

    const send = () =>
      Message.send({
        sender: builder,
        recipient: builder,
        kind: Kind.createForFirstMessage('note'),
        ...delivered(Body.create('Note to self.')),
        sentAt,
        idempotencyKey: Maybe.none(),
      });

    expect(send).toThrow(
      expect.objectContaining({
        code: 'recipient_self',
        message: 'You are builder-1: you cannot send a message to yourself.',
      }),
    );
  });

  it('is rebuilt from its primitives with every recipient and question state, told or not, and its send', () => {
    const first = {
      id: 'msg_3h8j2k5m7n9p1q4r6s8t',
      kind: 'question',
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: 'msg_3h8j2k5m7n9p1q4r6s8t',
      sentAt: '2026-12-11T09:30:12.345Z',
      state: 'unread',
      question: { state: 'pending' },
      body: 'Which parser?',
    } satisfies MessagePrimitives;
    const stored: MessagePrimitives[] = [
      first,
      {
        ...first,
        id: 'msg_7k2m9x4q8r1t5v3w6y0z',
        kind: 'answer',
        sender: 'builder-1',
        recipient: 'coordinator',
        replyTo: first.id,
        state: 'read',
        readAt: '2026-12-11T09:31:00.000Z',
        body: 'The fast one.',
        idempotencyKey: 'answer-1',
      },
      {
        ...first,
        state: 'acknowledged',
        readAt: '2026-12-11T09:31:00.000Z',
        acknowledgedAt: '2026-12-11T09:32:00.000Z',
        question: { state: 'answered', answer: 'msg_7k2m9x4q8r1t5v3w6y0z' },
      },
      { ...first, question: { state: 'abandoned', cause: 'withdrawn' } },
      { ...first, question: { state: 'abandoned', cause: 'removed', removed: 'builder-1' } },
      {
        ...first,
        question: { state: 'abandoned', cause: 'withdrawn' },
        abandonmentToldAt: '2026-12-11T09:33:00.000Z',
      },
      {
        ...first,
        id: 'msg_0000000000000000000a',
        recipient: 'builder-2',
        conversation: 'msg_0000000000000000000a',
        sentWith: first.id,
      },
    ];

    const rebuilt = stored.map((primitives) => Message.fromPrimitives(primitives).toPrimitives());

    expect(rebuilt).toEqual(stored);
  });

  it('was sent or received only by its two agents', () => {
    const message = sendFromCoordinator('note');

    const agents = ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      message.isSentOrReceivedBy(AgentName.create(name)),
    );

    expect(agents).toEqual([true, true, false]);
  });

  it('becomes read when its recipient reads it, recording when', () => {
    const message = sendFromCoordinator('note');

    message.readBy(AgentName.create('builder-1'), readAt);

    expect(message.toPrimitives()).toMatchObject({
      state: 'read',
      readAt: '2026-12-11T09:31:00.000Z',
    });
  });

  it('stays as it is when its sender reads it', () => {
    const message = sendFromCoordinator('note');
    const before = message.toPrimitives();

    message.readBy(AgentName.create('coordinator'), readAt);

    expect(message.toPrimitives()).toEqual(before);
  });

  it('keeps the time it was first read when its recipient reads it again', () => {
    const builder = AgentName.create('builder-1');
    const message = sendFromCoordinator('note');
    message.readBy(builder, readAt);

    message.readBy(builder, later);

    expect(message.toPrimitives()).toMatchObject({
      state: 'read',
      readAt: '2026-12-11T09:31:00.000Z',
    });
  });

  it('stays acknowledged when its recipient reads it', () => {
    const builder = AgentName.create('builder-1');
    const message = sendFromCoordinator('note');
    message.acknowledgeBy(builder, readAt);

    message.readBy(builder, later);

    expect(message.toPrimitives()).toMatchObject({ state: 'acknowledged' });
    expect(message.toPrimitives()).not.toHaveProperty('readAt');
  });

  it('becomes acknowledged when its recipient acknowledges it, recording when', () => {
    const builder = AgentName.create('builder-1');
    const message = sendFromCoordinator('note');
    message.readBy(builder, readAt);

    message.acknowledgeBy(builder, later);

    expect(message.toPrimitives()).toMatchObject({
      state: 'acknowledged',
      readAt: '2026-12-11T09:31:00.000Z',
      acknowledgedAt: '2026-12-11T09:40:00.000Z',
    });
  });

  it('goes from unread straight to acknowledged, without having been read', () => {
    const message = sendFromCoordinator('note');

    message.acknowledgeBy(AgentName.create('builder-1'), readAt);

    expect(message.toPrimitives()).toMatchObject({ state: 'acknowledged' });
    expect(message.toPrimitives()).not.toHaveProperty('readAt');
  });

  it('keeps the time it was first acknowledged when acknowledged again', () => {
    const builder = AgentName.create('builder-1');
    const message = sendFromCoordinator('note');
    message.acknowledgeBy(builder, readAt);

    message.acknowledgeBy(builder, later);

    expect(message.toPrimitives()).toMatchObject({
      state: 'acknowledged',
      acknowledgedAt: '2026-12-11T09:31:00.000Z',
    });
  });

  it('refuses to be acknowledged by its sender, staying as it is', () => {
    const message = sendFromCoordinator('note');
    const before = message.toPrimitives();

    const acknowledge = () => message.acknowledgeBy(AgentName.create('coordinator'), readAt);

    expect(acknowledge).toThrow(
      expect.objectContaining({
        code: 'not_recipient',
        message: `You sent ${message.id.value}: only its recipient can acknowledge it.`,
        details: { id: message.id.value },
      }),
    );
    expect(message.toPrimitives()).toEqual(before);
  });

  it('is repeated by a send only with the same recipient, kind, body and replied-to message', () => {
    const message = sendFromCoordinator('note', Maybe.some(IdempotencyKey.create('note-1')));
    const same = {
      to: 'builder-1',
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Build the parser.'),
    };

    const judged = [
      same,
      { ...same, to: 'builder-2' },
      { ...same, kind: Kind.createForFirstMessage('result') },
      { ...same, body: Body.create('Build the lexer.') },
      { kind: same.kind, body: same.body, replyTo: MessageId.generate() },
    ].map((content) => judgeRepeat(message, content));

    const conflict = expect.objectContaining({
      code: 'idempotency_key_conflict',
      message: `You already sent ${message.id.value} with the idempotency key "note-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
      details: { existing: message.id.value },
    });
    expect(judged).toEqual(['repeated', conflict, conflict, conflict, conflict]);
  });

  it('replies back to its sender in its conversation, as an unread message of the replier', () => {
    const note = sendFromCoordinator('note');

    const reply = note.reply({
      replier: AgentName.create('builder-1'),
      kind: Kind.create('note'),
      ...delivered(Body.create('On it.')),
      sentAt: readAt,
      idempotencyKey: Maybe.none(),
    });

    expect(reply.toPrimitives()).toEqual({
      id: reply.id.toPrimitives(),
      kind: 'note',
      sender: 'builder-1',
      recipient: 'coordinator',
      conversation: note.id.toPrimitives(),
      replyTo: note.id.toPrimitives(),
      sentAt: '2026-12-11T09:31:00.000Z',
      state: 'unread',
      body: 'On it.',
    });
  });

  it('keeps the conversation of the first message when replying to a reply, a question pending', () => {
    const note = sendFromCoordinator('note');
    const reply = note.reply(replyOf('builder-1', 'note'));

    const counter = reply.reply(replyOf('coordinator', 'question'));

    expect(counter.toPrimitives()).toMatchObject({
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: note.id.toPrimitives(),
      replyTo: reply.id.toPrimitives(),
      question: { state: 'pending' },
    });
  });

  it('sends a reply by its own sender to its recipient, in its conversation', () => {
    const note = sendFromCoordinator('note');

    const reply = note.reply(replyOf('coordinator', 'result'));

    expect(reply.toPrimitives()).toMatchObject({
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: note.id.toPrimitives(),
      replyTo: note.id.toPrimitives(),
    });
  });

  it('refuses an answer by its own sender, even to its own question', () => {
    const question = sendFromCoordinator('question');

    const answer = () => question.reply(replyOf('coordinator', 'answer'));

    expect(answer).toThrow(
      expect.objectContaining({
        code: 'not_recipient',
        message: `You sent ${question.id.value}: only its recipient can answer it. Reply with another kind (note, question or result).`,
        details: { id: question.id.value },
      }),
    );
  });

  it('refuses an answer to a message that is not a question', () => {
    const result = sendFromCoordinator('result');

    const answer = () => result.reply(replyOf('builder-1', 'answer'));

    expect(answer).toThrow(
      expect.objectContaining({
        code: 'not_a_question',
        message: `${result.id.value} is a result, not a question: only a question takes an answer. Reply with another kind (note, question or result), or acknowledge it if it needs no response.`,
        details: { id: result.id.value },
      }),
    );
  });

  it('is repeated by a reply only with the same kind, body and replied-to message', () => {
    const note = sendFromCoordinator('note');
    const reply = note.reply({
      ...replyOf('builder-1', 'result'),
      idempotencyKey: Maybe.some(IdempotencyKey.create('result-1')),
    });
    const same = {
      kind: Kind.create('result'),
      body: Body.create('A reply.'),
      replyTo: note.id,
    };

    const judged = [
      same,
      { ...same, replyTo: MessageId.generate() },
      { ...same, kind: Kind.create('note') },
      { ...same, body: Body.create('Another reply.') },
      { to: 'coordinator', kind: same.kind, body: same.body },
    ].map((content) => judgeRepeat(reply, content));

    const conflict = expect.objectContaining({
      code: 'idempotency_key_conflict',
      details: { existing: reply.id.value },
    });
    expect(judged).toEqual(['repeated', conflict, conflict, conflict, conflict]);
  });

  it('keeps the idempotency key its replier gave the reply', () => {
    const note = sendFromCoordinator('note');

    const reply = note.reply({
      ...replyOf('builder-1', 'result'),
      idempotencyKey: Maybe.some(IdempotencyKey.create('result-1')),
    });

    expect(reply.toPrimitives().idempotencyKey).toBe('result-1');
  });

  it('takes an answer when it is a question', () => {
    const question = sendFromCoordinator('question');

    const answer = question.reply(replyOf('builder-1', 'answer'));

    expect(answer.toPrimitives()).toMatchObject({
      kind: 'answer',
      sender: 'builder-1',
      recipient: 'coordinator',
      replyTo: question.id.toPrimitives(),
    });
  });

  it('judges the replier before whether an answer fits', () => {
    const note = sendFromCoordinator('note');

    const answer = () => note.reply(replyOf('coordinator', 'answer'));

    expect(answer).toThrow(expect.objectContaining({ code: 'not_recipient' }));
  });

  it('refuses to withdraw a message that is not a question, even for its sender', () => {
    const note = sendFromCoordinator('note');
    const before = note.toPrimitives();

    const withdraw = () => note.withdrawBy(AgentName.create('coordinator'));

    expect(withdraw).toThrow(
      expect.objectContaining({
        code: 'not_a_question',
        message: `${note.id.value} is a note, not a question: only a question can be withdrawn. There is nothing to withdraw.`,
        details: { id: note.id.value },
      }),
    );
    expect(note.toPrimitives()).toEqual(before);
  });

  it('judges whether it is a question before who withdraws it', () => {
    const note = sendFromCoordinator('note');
    const before = note.toPrimitives();

    const withdraw = () => note.withdrawBy(AgentName.create('builder-1'));

    expect(withdraw).toThrow(expect.objectContaining({ code: 'not_a_question' }));
    expect(note.toPrimitives()).toEqual(before);
  });
});

describe('A question', () => {
  it('is settled by its first answer, which it names', () => {
    const question = sendFromCoordinator('question');

    const answer = question.reply(replyOf('builder-1', 'answer'));
    question.settleBy(answer);

    expect(question.toPrimitives().question).toEqual({
      state: 'answered',
      answer: answer.id.toPrimitives(),
    });
  });

  it('is settled by an answer after its recipient acknowledged it', () => {
    const question = sendFromCoordinator('question');
    question.acknowledgeBy(AgentName.create('builder-1'), readAt);

    const answer = question.reply(replyOf('builder-1', 'answer'));
    question.settleBy(answer);

    expect(question.toPrimitives()).toMatchObject({
      state: 'acknowledged',
      question: { state: 'answered', answer: answer.id.toPrimitives() },
    });
  });

  it('changes nothing when it makes an answer, until the answer settles it', () => {
    const question = sendFromCoordinator('question');
    const before = question.toPrimitives();

    question.reply(replyOf('builder-1', 'answer'));

    expect(question.toPrimitives()).toEqual(before);
  });

  it('refuses the agent it was asked of before judging whether it was answered', () => {
    const question = sendFromCoordinator('question');
    question.settleBy(question.reply(replyOf('builder-1', 'answer')));

    const withdraw = () => question.withdrawBy(AgentName.create('builder-1'));

    expect(withdraw).toThrow(expect.objectContaining({ code: 'not_sender' }));
  });

  it('stays pending after a reply that is not an answer, a counter-question included', () => {
    const question = sendFromCoordinator('question');

    for (const kind of ['note', 'question', 'result']) {
      question.settleBy(question.reply(replyOf('builder-1', kind)));
    }

    expect(question.toPrimitives().question).toEqual({ state: 'pending' });
  });

  it('refuses a second answer, naming the first', () => {
    const question = sendFromCoordinator('question');
    const first = question.reply(replyOf('builder-1', 'answer'));
    question.settleBy(first);
    const before = question.toPrimitives();

    const second = () => question.reply(replyOf('builder-1', 'answer'));

    expect(second).toThrow(
      expect.objectContaining({
        code: 'question_answered',
        message: `${question.id.value} already has its answer, ${first.id.value}. A question takes one answer.`,
        details: { id: question.id.value, answer: first.id.value },
      }),
    );
    expect(question.toPrimitives()).toEqual(before);
  });

  it('refuses to be settled by a second answer made before the first settled it', () => {
    const question = sendFromCoordinator('question');
    const first = question.reply(replyOf('builder-1', 'answer'));
    const second = question.reply(replyOf('builder-1', 'answer'));
    question.settleBy(first);
    const before = question.toPrimitives();

    const settle = () => question.settleBy(second);

    expect(settle).toThrow(
      expect.objectContaining({
        code: 'question_answered',
        details: { id: question.id.value, answer: first.id.value },
      }),
    );
    expect(question.toPrimitives()).toEqual(before);
  });

  it('refuses an answer once its asker withdrew it', () => {
    const question = sendFromCoordinator('question');
    question.withdrawBy(AgentName.create('coordinator'));
    const before = question.toPrimitives();

    const answer = () => question.reply(replyOf('builder-1', 'answer'));

    expect(answer).toThrow(
      expect.objectContaining({
        code: 'question_abandoned',
        message: `${question.id.value} was abandoned: its asker withdrew it. It needs no answer.`,
        details: { id: question.id.value, cause: 'withdrawn' },
      }),
    );
    expect(question.toPrimitives()).toEqual(before);
  });

  it('refuses an answer once an agent of it was removed, naming that agent', () => {
    const question = sendFromCoordinator('question');
    question.abandonOnRemovalOf(AgentName.create('coordinator'));
    const before = question.toPrimitives();

    const answer = () => question.reply(replyOf('builder-1', 'answer'));

    expect(answer).toThrow(
      expect.objectContaining({
        code: 'question_abandoned',
        message: `${question.id.value} was abandoned: coordinator was removed. It needs no answer.`,
        details: { id: question.id.value, cause: 'removed', removed: 'coordinator' },
      }),
    );
    expect(question.toPrimitives()).toEqual(before);
  });

  it('is withdrawn by its asker, becoming abandoned', () => {
    const question = sendFromCoordinator('question');

    question.withdrawBy(AgentName.create('coordinator'));

    expect(question.toPrimitives().question).toEqual({ state: 'abandoned', cause: 'withdrawn' });
  });

  it('stays as it was, its cause included, when withdrawn after its abandonment', () => {
    const coordinator = AgentName.create('coordinator');
    const [withdrawn, removed] = [sendFromCoordinator('question'), sendFromCoordinator('question')];
    withdrawn.withdrawBy(coordinator);
    removed.abandonOnRemovalOf(AgentName.create('builder-1'));
    const before = [withdrawn.toPrimitives(), removed.toPrimitives()];

    withdrawn.withdrawBy(coordinator);
    removed.withdrawBy(coordinator);

    expect([withdrawn.toPrimitives(), removed.toPrimitives()]).toEqual(before);
  });

  it('refuses to be withdrawn by the agent it was asked of, staying pending', () => {
    const question = sendFromCoordinator('question');

    const withdraw = () => question.withdrawBy(AgentName.create('builder-1'));

    expect(withdraw).toThrow(
      expect.objectContaining({
        code: 'not_sender',
        message: `${question.id.value} was asked by coordinator: only its asker can withdraw it. Answer it instead.`,
        details: { id: question.id.value },
      }),
    );
    expect(question.toPrimitives().question).toEqual({ state: 'pending' });
  });

  it('refuses to be withdrawn once answered, naming the answer', () => {
    const question = sendFromCoordinator('question');
    const answer = question.reply(replyOf('builder-1', 'answer'));
    question.settleBy(answer);
    const before = question.toPrimitives();

    const withdraw = () => question.withdrawBy(AgentName.create('coordinator'));

    expect(withdraw).toThrow(
      expect.objectContaining({
        code: 'question_answered',
        details: { id: question.id.value, answer: answer.id.value },
      }),
    );
    expect(question.toPrimitives()).toEqual(before);
  });

  it('is abandoned when either agent is removed, recording which', () => {
    const [byAsker, byRecipient] = [
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
    ];

    byAsker.abandonOnRemovalOf(AgentName.create('coordinator'));
    byRecipient.abandonOnRemovalOf(AgentName.create('builder-1'));

    expect([byAsker.toPrimitives().question, byRecipient.toPrimitives().question]).toEqual([
      { state: 'abandoned', cause: 'removed', removed: 'coordinator' },
      { state: 'abandoned', cause: 'removed', removed: 'builder-1' },
    ]);
  });

  it('stays answered or withdrawn when an agent of it is removed', () => {
    const [answered, withdrawn] = [
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
    ];
    answered.settleBy(answered.reply(replyOf('builder-1', 'answer')));
    withdrawn.withdrawBy(AgentName.create('coordinator'));
    const before = [answered.toPrimitives(), withdrawn.toPrimitives()];

    for (const question of [answered, withdrawn]) {
      question.abandonOnRemovalOf(AgentName.create('builder-1'));
    }

    expect([answered.toPrimitives(), withdrawn.toPrimitives()]).toEqual(before);
  });

  it('is pending until it is answered or abandoned, and a note never is', () => {
    const [pending, answered, withdrawn, note] = [
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
      sendFromCoordinator('note'),
    ];
    answered.settleBy(answered.reply(replyOf('builder-1', 'answer')));
    withdrawn.withdrawBy(AgentName.create('coordinator'));

    const states = [pending, answered, withdrawn, note].map((message) =>
      message.isPendingQuestion(),
    );

    expect(states).toEqual([true, false, false, false]);
  });

  it('is news for the agent it was asked of once its asker withdraws it, never for its asker', () => {
    const question = sendFromCoordinator('question');

    question.withdrawBy(AgentName.create('coordinator'));

    expect([
      question.isUntoldAbandonmentFor(AgentName.create('builder-1')),
      question.isUntoldAbandonmentFor(AgentName.create('coordinator')),
    ]).toEqual([true, false]);
  });

  it('is news for the agent that was not removed, never for the one removed', () => {
    const [coordinator, builder] = [AgentName.create('coordinator'), AgentName.create('builder-1')];
    const [byAsker, byRecipient] = [
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
    ];

    byAsker.abandonOnRemovalOf(coordinator);
    byRecipient.abandonOnRemovalOf(builder);

    expect([
      byAsker.isUntoldAbandonmentFor(builder),
      byAsker.isUntoldAbandonmentFor(coordinator),
      byRecipient.isUntoldAbandonmentFor(coordinator),
      byRecipient.isUntoldAbandonmentFor(builder),
    ]).toEqual([true, false, true, false]);
  });

  it('names the agent its abandonment is news for: the one that did not cause it', () => {
    const [coordinator, builder] = [AgentName.create('coordinator'), AgentName.create('builder-1')];
    const [withdrawn, askerRemoved, recipientRemoved, pending] = [
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
    ];
    withdrawn.withdrawBy(coordinator);
    askerRemoved.abandonOnRemovalOf(coordinator);
    recipientRemoved.abandonOnRemovalOf(builder);

    const toldOf = [withdrawn, askerRemoved, recipientRemoved, pending].map((question) =>
      question.abandonmentNewsFor().map((agent) => agent.value),
    );

    expect(toldOf).toEqual([
      Maybe.some('builder-1'),
      Maybe.some('builder-1'),
      Maybe.some('coordinator'),
      Maybe.none(),
    ]);
  });

  it('is no abandonment news while pending or answered, nor is a note', () => {
    const builder = AgentName.create('builder-1');
    const [pending, answered, note] = [
      sendFromCoordinator('question'),
      sendFromCoordinator('question'),
      sendFromCoordinator('note'),
    ];
    answered.settleBy(answered.reply(replyOf('builder-1', 'answer')));

    const news = [pending, answered, note].map((message) =>
      message.isUntoldAbandonmentFor(builder),
    );

    expect(news).toEqual([false, false, false]);
  });

  it('tells its abandonment once, recording when, and is news no more', () => {
    const builder = AgentName.create('builder-1');
    const question = sendFromCoordinator('question');
    question.withdrawBy(AgentName.create('coordinator'));

    question.tellAbandonmentTo(builder, readAt);
    question.tellAbandonmentTo(builder, later);

    expect(question.toPrimitives().abandonmentToldAt).toBe('2026-12-11T09:31:00.000Z');
    expect(question.isUntoldAbandonmentFor(builder)).toBe(false);
  });

  it('tells its abandonment only to the agent that did not cause it', () => {
    const question = sendFromCoordinator('question');
    question.withdrawBy(AgentName.create('coordinator'));
    const before = question.toPrimitives();

    question.tellAbandonmentTo(AgentName.create('coordinator'), readAt);
    question.tellAbandonmentTo(AgentName.create('builder-2'), readAt);

    expect(question.toPrimitives()).toEqual(before);
    expect(question.isUntoldAbandonmentFor(AgentName.create('builder-1'))).toBe(true);
  });
});

const asker = AgentName.create('coordinator');
const asked = AgentName.create('builder-1');

const heldBy = (hook: string, hooksRun: string[] = [hook]) => ({
  state: 'held' as const,
  hook: HookName.fromPrimitives(hook),
  reason: Reason.parse(`Held by ${hook}.`).getOrThrow(),
  tellSender: true,
  hooksRun: hooksRun.map(HookName.fromPrimitives),
});

const heldFromCoordinator = (kind: string) =>
  Message.send({
    sender: asker,
    recipient: asked,
    kind: Kind.createForFirstMessage(kind),
    ...delivered(Body.create('Build the parser.')),
    initialState: heldBy('loop-guard'),
    sentAt,
    idempotencyKey: Maybe.none(),
  });

const holdOf = (message: Message) => message.toPrimitives().hold;

const rewritten = (message: Message) =>
  Message.fromPrimitives({ ...message.toPrimitives(), rewritten: true });

describe('A message as its gates left it', () => {
  it('takes the id, body and trust mark it is given', () => {
    const id = MessageId.generate();

    const message = Message.send({
      sender: asker,
      recipient: asked,
      kind: Kind.createForFirstMessage('note'),
      id,
      body: Body.create('[data] Build the parser.'),
      trust: Maybe.some('untrusted'),
      senderBody: Maybe.none(),
      rewritten: false,
      initialState: { state: 'unread' },
      sentAt,
      idempotencyKey: Maybe.none(),
    });

    expect(message.toPrimitives()).toMatchObject({
      id: id.value,
      conversation: id.value,
      trust: 'untrusted',
      body: '[data] Build the parser.',
      state: 'unread',
    });
  });

  it('takes the id and body of a reply it is given', () => {
    const note = sendFromCoordinator('note');
    const id = MessageId.generate();

    const reply = note.reply({ ...replyOf('builder-1', 'note'), id, body: Body.create('On it.') });

    expect(reply.toPrimitives()).toMatchObject({ id: id.value, body: 'On it.' });
  });

  it('takes the trust mark and the held state of a reply it is given', () => {
    const note = sendFromCoordinator('note');

    const reply = note.reply({
      ...replyOf('builder-1', 'note'),
      trust: Maybe.some('untrusted'),
      initialState: heldBy('scan'),
    });

    expect(reply.toPrimitives()).toMatchObject({
      trust: 'untrusted',
      state: 'unread',
      hold: { state: 'held', hook: 'scan', hooksRun: ['scan'] },
    });
  });

  it('is stored held, still unread underneath, with its hook, reason and the hooks that ran', () => {
    const message = heldFromCoordinator('note');

    expect(message.toPrimitives()).toMatchObject({
      state: 'unread',
      hold: {
        state: 'held',
        hook: 'loop-guard',
        reason: 'Held by loop-guard.',
        tellSender: true,
        hooksRun: ['loop-guard'],
      },
    });
  });

  it('reads back every hold, trust, sender copy and rewrite mark it was stored with', () => {
    const primitives: MessagePrimitives = {
      ...sendFromCoordinator('note').toPrimitives(),
      hold: {
        state: 'rejected',
        hook: 'scan',
        reason: 'Injection.',
        tellSender: false,
        hooksRun: ['loop-guard', 'scan'],
        heldToldAt: '2026-12-11T09:31:00.000Z',
        rejectionToldAt: '2026-12-11T09:40:00.000Z',
      },
      trust: 'untrusted',
      senderBody: 'Build the parser, with the token.',
      rewritten: true,
    };

    expect(Message.fromPrimitives(primitives).toPrimitives()).toEqual(primitives);
  });

  it('is repeated by another body once a hook rewrote it, still compared on recipient, kind and replied-to message', () => {
    const message = rewritten(
      sendFromCoordinator('note', Maybe.some(IdempotencyKey.create('n-1'))),
    );
    const same = { to: 'builder-1', kind: Kind.create('note'), body: Body.create('Other words.') };

    const judged = [
      same,
      { ...same, to: 'builder-2' },
      { ...same, kind: Kind.create('result') },
      { kind: same.kind, body: same.body, replyTo: MessageId.generate() },
    ].map((content) => judgeRepeat(message, content));

    const conflict = expect.objectContaining({ code: 'idempotency_key_conflict' });
    expect(judged).toEqual(['repeated', conflict, conflict, conflict]);
  });

  it('is repeated by a reply with another body once a hook rewrote it', () => {
    const note = sendFromCoordinator('note');
    const reply = rewritten(
      note.reply({
        ...replyOf('builder-1', 'result'),
        idempotencyKey: Maybe.some(IdempotencyKey.create('r-1')),
      }),
    );

    const judged = judgeRepeat(reply, {
      kind: Kind.create('result'),
      body: Body.create('Other words.'),
      replyTo: note.id,
    });

    expect(judged).toBe('repeated');
  });
});

describe('A message whose hooks rewrote it', () => {
  it('keeps the rewrite mark and the sender copy it is sent with', () => {
    const message = Message.send({
      sender: asker,
      recipient: asked,
      kind: Kind.createForFirstMessage('note'),
      ...delivered(Body.create('[redacted] Build the parser.')),
      senderBody: Maybe.some(Body.create('Build the parser.')),
      rewritten: true,
      sentAt,
      idempotencyKey: Maybe.some(IdempotencyKey.create('task-42')),
    });

    expect(message.isRewritten()).toBe(true);
    expect(message.toPrimitives()).toMatchObject({
      body: '[redacted] Build the parser.',
      senderBody: 'Build the parser.',
      rewritten: true,
    });
  });

  it('takes the rewrite mark and the sender copy of a reply', () => {
    const note = sendFromCoordinator('note');

    const reply = note.reply({
      ...replyOf('builder-1', 'note'),
      senderBody: Maybe.some(Body.create('Mine.')),
      rewritten: true,
    });

    expect(reply.toPrimitives()).toMatchObject({ senderBody: 'Mine.', rewritten: true });
  });

  it('marks the first message of a send rewritten once a hook rewrote it', () => {
    const message = sendFromCoordinator('note', Maybe.some(IdempotencyKey.create('task-42')));

    message.markRewritten();

    expect(message.isRewritten()).toBe(true);
  });

  it('names the first message of its send, which holds the key', () => {
    const first = sendFromCoordinator('note');

    const later = first.sendAlsoTo({
      recipient: AgentName.create('builder-2'),
      ...delivered(Body.create('Build the parser.')),
      senderBody: Maybe.some(Body.create('Copy.')),
      rewritten: true,
    });

    expect(later.firstOfSend()).toEqual(Maybe.some(first.id));
    expect(first.firstOfSend()).toEqual(Maybe.none());
    expect(later.isRewritten()).toBe(false);
    expect(later.toPrimitives().senderBody).toBe('Copy.');
  });

  it('gives its hooks every field of the Message shape it has', () => {
    const question = sendFromCoordinator('question');
    const reply = question.reply({
      ...replyOf('builder-1', 'note'),
      trust: Maybe.some('untrusted'),
    });

    const gated = reply.atTheGates();

    expect(gated).toEqual({
      id: reply.id,
      kind: Kind.create('note'),
      from: AgentName.create('builder-1'),
      to: AgentName.create('coordinator'),
      conversation: question.id,
      replyTo: Maybe.some(question.id),
      trust: Maybe.some('untrusted'),
      body: Body.create('A reply.'),
    });
  });

  it('is released with the body and trust mark its remaining hooks left, keeping the sender copy', () => {
    const message = heldFromCoordinator('note');

    message.release([HookName.fromPrimitives('scan')], {
      rewrite: Maybe.some(Body.create('[data] Build the parser.')),
      trust: Maybe.some('untrusted'),
    });

    expect(message.toPrimitives()).toMatchObject({
      body: '[data] Build the parser.',
      senderBody: 'Build the parser.',
      trust: 'untrusted',
    });
  });

  it('keeps its first sender copy when a release rewrites a body a deliver hook rewrote', () => {
    const message = Message.fromPrimitives({
      ...heldFromCoordinator('note').toPrimitives(),
      body: 'Once rewritten.',
      senderBody: 'As sent.',
    });

    message.release([], { rewrite: Maybe.some(Body.create('Twice.')), trust: Maybe.none() });

    expect(message.toPrimitives()).toMatchObject({ body: 'Twice.', senderBody: 'As sent.' });
  });

  it('keeps its body when its remaining hooks rewrote nothing', () => {
    const message = heldFromCoordinator('note');

    message.release([], { rewrite: Maybe.none(), trust: Maybe.some('untrusted') });

    expect(message.toPrimitives()).toMatchObject({ body: 'Build the parser.', trust: 'untrusted' });
    expect(message.toPrimitives().senderBody).toBeUndefined();
  });

  it('is held again with the body and trust mark the hooks before the new hold left', () => {
    const message = heldFromCoordinator('note');

    message.holdAgain({
      ...heldBy('scan'),
      left: {
        rewrite: Maybe.some(Body.create('[data] Build it.')),
        trust: Maybe.some('untrusted'),
      },
    });

    expect(message.toPrimitives()).toMatchObject({
      body: '[data] Build it.',
      senderBody: 'Build the parser.',
      trust: 'untrusted',
      hold: { state: 'held', hook: 'scan' },
    });
  });
});

describe('A held message', () => {
  it('names the hook that holds it and its reason, the latest hold once held again', () => {
    const message = heldFromCoordinator('note');
    const first = message.holdOf().getOrThrow();
    message.holdAgain({ ...heldBy('scan'), left: leftUnchanged });

    const again = message.holdOf().getOrThrow();

    expect([first.hook.value, first.reason]).toEqual(['loop-guard', 'Held by loop-guard.']);
    expect([again.hook.value, again.reason]).toEqual(['scan', 'Held by scan.']);
  });

  it('has no hold when it was never held', () => {
    const message = sendFromCoordinator('note');

    expect(message.holdOf().isNone()).toBe(true);
  });

  it('is under the same hold as a copy taken before no decision came between', () => {
    const message = heldFromCoordinator('note');
    const judged = Message.fromPrimitives(message.toPrimitives());

    expect(message.isHeldAs(judged)).toBe(true);
  });

  it.each([
    [
      'held again by another hook',
      (message: Message) => message.holdAgain({ ...heldBy('scan'), left: leftUnchanged }),
    ],
    ['released', (message: Message) => message.release([], leftUnchanged)],
    [
      'held again by its hook after more hooks ran',
      (message: Message) =>
        message.holdAgain({ ...heldBy('loop-guard', ['scan']), left: leftUnchanged }),
    ],
  ])('is under another hold once it was %s', (_case, decide) => {
    const message = heldFromCoordinator('note');
    const judged = Message.fromPrimitives(message.toPrimitives());

    decide(message);

    expect(message.isHeldAs(judged)).toBe(false);
  });

  it('is released unread, adding the hooks the release ran', () => {
    const message = heldFromCoordinator('note');

    message.release([HookName.fromPrimitives('scan')], leftUnchanged);

    expect(message.toPrimitives()).toMatchObject({
      state: 'unread',
      hold: { state: 'released', hook: 'loop-guard', hooksRun: ['loop-guard', 'scan'] },
    });
  });

  it('is rejected for good, keeping its hook and reason for the operator', () => {
    const message = heldFromCoordinator('note');

    message.reject([]);

    expect(holdOf(message)).toMatchObject({
      state: 'rejected',
      hook: 'loop-guard',
      reason: 'Held by loop-guard.',
    });
    expect(message.toPrimitives().question).toBeUndefined();
  });

  it('abandons a pending question it rejects, which is news for its asker alone', () => {
    const question = heldFromCoordinator('question');

    question.reject([HookName.fromPrimitives('scan')]);

    expect(question.toPrimitives().question).toEqual({ state: 'abandoned', cause: 'rejected' });
    expect(holdOf(question)?.hooksRun).toEqual(['loop-guard', 'scan']);
    expect(question.isUntoldAbandonmentFor(asker)).toBe(true);
    expect(question.isUntoldAbandonmentFor(asked)).toBe(false);
  });

  it('keeps the cause of a question already abandoned when rejected', () => {
    const question = heldFromCoordinator('question');
    question.withdrawBy(asker);

    question.reject([]);

    expect(question.toPrimitives().question).toEqual({ state: 'abandoned', cause: 'withdrawn' });
  });

  it('refuses an answer to a question its operator rejected as withheld, before its abandonment', () => {
    const question = heldFromCoordinator('question');
    question.reject([]);

    const answer = () => question.reply(replyOf('builder-1', 'answer'));

    expect(answer).toThrow(
      expect.objectContaining({
        code: 'message_withheld',
        details: { id: question.id.value, state: 'rejected' },
      }),
    );
  });

  it('is held again by a later hook, which replaces the hook, reason and tell_sender and clears the told hold', () => {
    const message = heldFromCoordinator('note');
    message.tellHoldTo(asker, readAt);

    message.holdAgain({ ...heldBy('scan', ['scan']), tellSender: false, left: leftUnchanged });

    expect(holdOf(message)).toEqual({
      state: 'held',
      hook: 'scan',
      reason: 'Held by scan.',
      tellSender: false,
      hooksRun: ['loop-guard', 'scan'],
    });
  });

  it('records its hold told to its sender once, at the first telling', () => {
    const message = heldFromCoordinator('note');

    message.tellHoldTo(asked, readAt);
    const toldToRecipient = holdOf(message)?.heldToldAt;
    message.tellHoldTo(asker, readAt);
    message.tellHoldTo(asker, later);

    expect(toldToRecipient).toBeUndefined();
    expect(holdOf(message)?.heldToldAt).toBe(readAt.toISOString());
    expect(holdOf(message)?.rejectionToldAt).toBeUndefined();
  });

  it('records its rejection told to its sender once, telling an untold hold with it', () => {
    const message = heldFromCoordinator('note');
    message.reject([]);

    message.tellRejectionTo(asked, readAt);
    const toldToRecipient = holdOf(message)?.rejectionToldAt;
    message.tellRejectionTo(asker, readAt);
    message.tellRejectionTo(asker, later);

    expect(toldToRecipient).toBeUndefined();
    expect(holdOf(message)).toMatchObject({
      heldToldAt: readAt.toISOString(),
      rejectionToldAt: readAt.toISOString(),
    });
  });

  it('keeps the time its hold was told when its rejection is told later', () => {
    const message = heldFromCoordinator('note');
    message.tellHoldTo(asker, readAt);
    message.reject([]);

    message.tellRejectionTo(asker, later);

    expect(holdOf(message)).toMatchObject({
      heldToldAt: readAt.toISOString(),
      rejectionToldAt: later.toISOString(),
    });
  });
});

describe('The decisions on a hold', () => {
  const inState = (state: 'held' | 'released' | 'rejected' | 'never held') => {
    if (state === 'never held') {
      return sendFromCoordinator('question');
    }
    const message = heldFromCoordinator('question');
    if (state === 'released') {
      message.release([], leftUnchanged);
    }
    if (state === 'rejected') {
      message.reject([]);
    }
    return message;
  };
  const decisions: [string, (message: Message) => void][] = [
    ['release', (message) => message.release([], leftUnchanged)],
    ['reject', (message) => message.reject([])],
    ['hold again', (message) => message.holdAgain({ ...heldBy('scan'), left: leftUnchanged })],
  ];

  it.each(
    decisions.flatMap(([name, decide]) =>
      (['released', 'rejected', 'never held'] as const).map(
        (state) => [name, state, decide] as const,
      ),
    ),
  )('refuses to %s a message %s, changing nothing', (_, state, decide) => {
    const message = inState(state);
    const before = message.toPrimitives();

    expect(() => decide(message)).toThrow(
      expect.objectContaining({
        code: 'message_not_held',
        message: `${message.id.value} is not held. ripple hold list shows the held messages.`,
        details: { id: message.id.value },
      }),
    );
    expect(message.toPrimitives()).toEqual(before);
  });

  it.each(decisions)('lets the operator %s a held message', (_, decide) => {
    const message = inState('held');
    const before = message.toPrimitives();

    decide(message);

    expect(message.toPrimitives()).not.toEqual(before);
  });

  it.each(['held', 'released', 'never held'] as const)(
    'tells no rejection of a message %s',
    (state) => {
      const message = inState(state);
      const before = holdOf(message);

      message.tellRejectionTo(asker, readAt);

      expect(holdOf(message)).toEqual(before);
    },
  );

  it('tells no hold of a message never held', () => {
    const message = inState('never held');
    const before = message.toPrimitives();

    message.tellHoldTo(asker, readAt);

    expect(message.toPrimitives()).toEqual(before);
  });
});

describe('A question with a held answer', () => {
  const heldAnswerTo = (question: Message) =>
    question.reply({ ...replyOf('builder-1', 'answer'), initialState: heldBy('scan') });

  it('stays pending, recording its held answer, which settles nothing', () => {
    const question = sendFromCoordinator('question');
    const answer = heldAnswerTo(question);

    question.settleBy(answer);

    expect(question.toPrimitives()).toMatchObject({
      question: { state: 'pending' },
      heldAnswer: answer.id.value,
    });
    expect(question.isOwedBy(asked)).toBe(false);
  });

  it('refuses a second answer while one is held, naming it', () => {
    const question = sendFromCoordinator('question');
    const answer = heldAnswerTo(question);
    question.settleBy(answer);

    const second = () => question.reply(replyOf('builder-1', 'answer'));

    expect(second).toThrow(
      expect.objectContaining({
        code: 'answer_held',
        message: `${question.id.value} has an answer, ${answer.id.value}, held for your operator. Wait for news, or tell your operator.`,
        details: { id: question.id.value, answer: answer.id.value },
      }),
    );
  });

  it('refuses an answer to a question withdrawn while its answer is held as abandoned', () => {
    const question = sendFromCoordinator('question');
    question.settleBy(heldAnswerTo(question));
    question.withdrawBy(asker);

    const second = () => question.reply(replyOf('builder-1', 'answer'));

    expect(second).toThrow(expect.objectContaining({ code: 'question_abandoned' }));
  });

  it('is settled by its answer once released', () => {
    const question = sendFromCoordinator('question');
    const answer = heldAnswerTo(question);
    question.settleBy(answer);

    question.settleByReleased(answer);

    expect(question.toPrimitives().question).toEqual({
      state: 'answered',
      answer: answer.id.value,
    });
    expect(question.toPrimitives()).not.toHaveProperty('heldAnswer');
  });

  it('keeps its abandonment when its held answer is released after a withdrawal', () => {
    const question = sendFromCoordinator('question');
    const answer = heldAnswerTo(question);
    question.settleBy(answer);
    question.withdrawBy(asker);

    question.settleByReleased(answer);

    expect(question.toPrimitives().question).toEqual({ state: 'abandoned', cause: 'withdrawn' });
  });

  it('takes another answer once its held answer is rejected', () => {
    const question = sendFromCoordinator('question');
    const answer = heldAnswerTo(question);
    question.settleBy(answer);

    question.freeHeldAnswer();
    const second = question.reply(replyOf('builder-1', 'answer'));
    question.settleBy(second);

    expect(question.toPrimitives().question).toEqual({
      state: 'answered',
      answer: second.id.value,
    });
    expect(question.isOwedBy(asked)).toBe(false);
  });

  it('is owed by its recipient only while pending with no held answer', () => {
    const question = sendFromCoordinator('question');

    expect(question.isOwedBy(asked)).toBe(true);
    expect(question.isOwedBy(asker)).toBe(false);
  });
});

describe('Who sees a held message', () => {
  const decisions: [
    string,
    (message: Message) => void,
    boolean,
    ReturnType<Message['wireState']>,
  ][] = [
    ['held', () => {}, false, 'held'],
    ['rejected', (message) => message.reject([]), false, 'rejected'],
    ['released', (message) => message.release([], leftUnchanged), true, 'unread'],
  ];

  it.each(decisions)('a message %s is seen by its recipient: %p', (_, decide, seen, wireState) => {
    const message = heldFromCoordinator('question');

    decide(message);

    expect(message.isVisibleTo(asked)).toBe(seen);
    expect(message.isVisibleTo(asker)).toBe(true);
    expect(message.wireState()).toBe(wireState);
  });

  it('is seen by both its agents, and only them, when never held', () => {
    const message = sendFromCoordinator('note');

    expect(
      [asker, asked, AgentName.create('builder-2')].map((agent) => message.isVisibleTo(agent)),
    ).toEqual([true, true, false]);
    expect(message.wireState()).toBe('unread');
  });

  it('tells its recipient nothing of the abandonment of a held question', () => {
    const question = heldFromCoordinator('question');

    question.withdrawBy(asker);

    expect(question.isUntoldAbandonmentFor(asked)).toBe(false);
  });

  it('is owed by its recipient no more while held', () => {
    expect(heldFromCoordinator('question').isOwedBy(asked)).toBe(false);
  });
});

describe('What a sender is still to be told of a hold', () => {
  const untold = (message: Message, agent = asker) =>
    message.untoldHoldFor(agent).fold(
      () => 'nothing',
      (fact) => fact,
    );

  it('is the hold of a held message, to its sender only', () => {
    const message = heldFromCoordinator('note');

    expect(untold(message)).toBe('held');
    expect(untold(message, asked)).toBe('nothing');
    expect(untold(sendFromCoordinator('note'))).toBe('nothing');
  });

  it('is the hold of a message released before it was told', () => {
    const message = heldFromCoordinator('note');
    message.release([], leftUnchanged);

    expect(untold(message)).toBe('held');
  });

  it('is the rejection alone of a message rejected before or after its hold was told', () => {
    const untoldHold = heldFromCoordinator('note');
    untoldHold.reject([]);
    const toldHold = heldFromCoordinator('note');
    toldHold.tellHoldTo(asker, readAt);
    toldHold.reject([]);

    expect([untold(untoldHold), untold(toldHold)]).toEqual(['rejected', 'rejected']);
  });

  it('is nothing once told, and nothing for a rejected question, told through its abandonment', () => {
    const told = heldFromCoordinator('note');
    told.tellHoldTo(asker, readAt);
    const question = heldFromCoordinator('question');
    question.reject([]);

    expect([untold(told), untold(question)]).toEqual(['nothing', 'nothing']);
  });

  it('marks the hold of a rejected question told when its abandonment is told', () => {
    const question = heldFromCoordinator('question');
    question.reject([]);

    question.tellAbandonmentTo(asker, readAt);

    expect(holdOf(question)).toMatchObject({
      heldToldAt: readAt.toISOString(),
      rejectionToldAt: readAt.toISOString(),
    });
  });
});

describe('A reply to a message withheld from its recipient', () => {
  it.each(['note', 'question', 'answer'])('is refused to its sender as a %s while held', (kind) => {
    const message = heldFromCoordinator('question');

    const reply = () => message.reply({ ...replyOf('coordinator', kind) });

    expect(reply).toThrow(
      expect.objectContaining({
        code: 'message_withheld',
        message: `${message.id.value} is held for your operator and has not reached its recipient, so it takes no reply. Wait for news, or tell your operator.`,
        details: { id: message.id.value, state: 'held' },
      }),
    );
  });

  it('is refused once the message is rejected', () => {
    const message = heldFromCoordinator('note');
    message.reject([]);

    const reply = () => message.reply(replyOf('coordinator', 'note'));

    expect(reply).toThrow(
      expect.objectContaining({
        code: 'message_withheld',
        message: `${message.id.value} was rejected and never reached its recipient, so it takes no reply. Tell your operator if it still matters.`,
        details: { id: message.id.value, state: 'rejected' },
      }),
    );
  });

  it('is taken once the message is released', () => {
    const message = heldFromCoordinator('note');
    message.release([], leftUnchanged);

    const reply = message.reply(replyOf('coordinator', 'note'));

    expect(reply.toPrimitives()).toMatchObject({ replyTo: message.id.value });
  });
});
