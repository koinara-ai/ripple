import { describe, expect, it } from 'bun:test';
import { Message } from '@/messaging/domain/entities/Message';
import { Send, type SendContent } from '@/messaging/domain/entities/Send';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';
import { mapNonEmpty, type NonEmptyList } from '@/shared/domain/NonEmptyList';

const sentAt = new Date('2026-12-11T09:30:12.345Z');

const sendTo = (recipients: NonEmptyList<string>, kind = 'note') =>
  Send.create({
    sender: AgentName.create('coordinator'),
    deliveries: mapNonEmpty(recipients, (name) => ({
      recipient: AgentName.create(name),
      ...delivered(Body.create('Build the parser.')),
    })),
    kind: Kind.createForFirstMessage(kind),
    sentAt,
    idempotencyKey: Maybe.some(IdempotencyKey.create('note-1')),
  });

// A send as the store gives it back: its first message, and the later ones that it finds apart.
const splitFirst = (send: Send) => {
  const [first, ...later] = send.messages();
  return [first, later] as const;
};

// Whether a send under a key already used repeats the earlier one, or the refusal it gets.
const judgeRepeat = (earlier: Send, content: SendContent) => {
  try {
    earlier.checkRepeatedBy(content);
    return 'repeated';
  } catch (error) {
    return error;
  }
};

describe('A send', () => {
  it('gives each recipient its own first message, the key on the first, the others linked to it', () => {
    const send = sendTo(['builder-1', 'builder-2']);

    const primitives = send.messages().map((message) => message.toPrimitives());

    const [firstMessage, secondMessage] = send.messages();
    if (secondMessage === undefined) {
      throw new Error('The send has a second message.');
    }
    const [first, second] = [firstMessage.id.value, secondMessage.id.value];
    const shared = {
      kind: 'note',
      sender: 'coordinator',
      sentAt: '2026-12-11T09:30:12.345Z',
      state: 'unread',
      body: 'Build the parser.',
    } as const;
    expect(primitives).toEqual([
      {
        ...shared,
        id: first,
        recipient: 'builder-1',
        conversation: first,
        idempotencyKey: 'note-1',
      },
      { ...shared, id: second, recipient: 'builder-2', conversation: second, sentWith: first },
    ]);
    expect(second).not.toBe(first);
  });

  it('gives each recipient of a question its own pending question', () => {
    const send = sendTo(['builder-1', 'builder-2'], 'question');

    const questions = send.messages().map((message) => message.toPrimitives().question);

    expect(questions).toEqual([{ state: 'pending' }, { state: 'pending' }]);
  });

  it('is refused when its recipients hold its own sender', () => {
    const create = () => sendTo(['builder-1', 'coordinator']);

    expect(create).toThrow(
      expect.objectContaining({
        code: 'recipient_self',
        message: 'You are coordinator: you cannot send a message to yourself.',
      }),
    );
  });

  it('is repeated only by the same recipients in the same order, kind and body, naming its first message', () => {
    const send = sendTo(['builder-1', 'builder-2', 'builder-3']);
    const stored = Send.fromStored(...splitFirst(send));
    const same: SendContent = {
      to: ['builder-1', 'builder-2', 'builder-3'],
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Build the parser.'),
      key: IdempotencyKey.create('note-1'),
    };

    const variants: SendContent[] = [
      same,
      { ...same, to: ['builder-2', 'builder-1', 'builder-3'] },
      { ...same, to: ['builder-1', 'builder-2'] },
      { ...same, to: ['builder-1'] },
      { ...same, to: ['builder-1', 'builder-2', 'builder-3', 'builder-4'] },
      { ...same, to: ['builder-1', 'builder-2', 'builder-4'] },
      { ...same, kind: Kind.createForFirstMessage('question') },
      { ...same, body: Body.create('Build the lexer.') },
    ];

    const judged = variants.map((content) => judgeRepeat(stored, content));

    const [first] = send.messages();
    const conflict = expect.objectContaining({
      code: 'idempotency_key_conflict',
      details: { existing: first.id.value },
    });
    expect(judged).toEqual([
      'repeated',
      conflict,
      conflict,
      conflict,
      conflict,
      conflict,
      conflict,
      conflict,
    ]);
  });

  it('to one agent is repeated by that one name alone, and refused for a list that adds another, naming its message', () => {
    const send = sendTo(['builder-1']);
    const [first] = send.messages();
    const stored = Send.fromStored(first, []);
    const same: SendContent = {
      to: ['builder-1'],
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Build the parser.'),
      key: IdempotencyKey.create('note-1'),
    };

    const variants: SendContent[] = [same, { ...same, to: ['builder-1', 'builder-2'] }];

    const judged = variants.map((content) => judgeRepeat(stored, content));

    expect(judged).toEqual([
      'repeated',
      expect.objectContaining({
        code: 'idempotency_key_conflict',
        details: { existing: first.id.value },
      }),
    ]);
  });

  it('is refused for other content under the key given, even when its own messages carry none', () => {
    const send = Send.create({
      sender: AgentName.create('coordinator'),
      deliveries: [
        {
          recipient: AgentName.create('builder-1'),
          ...delivered(Body.create('Build the parser.')),
        },
      ],
      kind: Kind.createForFirstMessage('note'),
      sentAt,
      idempotencyKey: Maybe.none(),
    });
    const [first] = send.messages();

    const judged = judgeRepeat(send, {
      to: ['builder-2'],
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Build the parser.'),
      key: IdempotencyKey.create('note-1'),
    });

    expect(judged).toEqual(
      expect.objectContaining({
        code: 'idempotency_key_conflict',
        message: `You already sent ${first.id.value} with the idempotency key "note-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
        details: { existing: first.id.value },
      }),
    );
  });
});

describe('A send as its gates left each message', () => {
  const draft = {
    sender: AgentName.create('coordinator'),
    kind: Kind.createForFirstMessage('note'),
    sentAt,
    idempotencyKey: Maybe.some(IdempotencyKey.create('note-1')),
  };

  it('keeps the id and body each message was given, the second one included', () => {
    const [first, second] = [delivered(Body.create('Plain.')), delivered(Body.create('Wrapped.'))];

    const send = Send.create({
      ...draft,
      deliveries: [
        { recipient: AgentName.create('builder-1'), ...first },
        { recipient: AgentName.create('builder-2'), ...second },
      ],
    });

    expect(send.messages().map((message) => message.toPrimitives())).toMatchObject([
      { id: first.id.value, body: 'Plain.' },
      { id: second.id.value, body: 'Wrapped.', sentWith: first.id.value },
    ]);
  });

  it('gives the second message its own trust mark and held state', () => {
    const send = Send.create({
      ...draft,
      deliveries: [
        { recipient: AgentName.create('builder-1'), ...delivered(Body.create('Plain.')) },
        {
          recipient: AgentName.create('builder-2'),
          ...delivered(Body.create('Plain.')),
          trust: Maybe.some('untrusted'),
          initialState: {
            state: 'held',
            hook: HookName.fromPrimitives('scan'),
            reason: Reason.parse('Injection.').getOrThrow(),
            tellSender: false,
            hooksRun: [HookName.fromPrimitives('scan')],
          },
        },
      ],
    });

    const [first, second] = send.messages().map((message) => message.toPrimitives());

    expect(first).not.toHaveProperty('trust');
    expect(first).not.toHaveProperty('hold');
    expect(second).toMatchObject({
      trust: 'untrusted',
      hold: { state: 'held', hook: 'scan', reason: 'Injection.', tellSender: false },
    });
  });

  it.each([
    [[false, true], true],
    [[true, false], true],
    [[false, false], false],
  ])('puts the rewrite mark on its first message when a chain rewrote (%j)', (chains, marked) => {
    const [first, second] = chains as [boolean, boolean];

    const send = Send.create({
      ...draft,
      deliveries: [
        {
          recipient: AgentName.create('builder-1'),
          ...delivered(Body.create('Plain.')),
          rewritten: first,
        },
        {
          recipient: AgentName.create('builder-2'),
          ...delivered(Body.create('Plain.')),
          rewritten: second,
        },
      ],
    });

    expect(send.messages().map((message) => message.isRewritten())).toEqual([marked, false]);
  });

  it('is repeated by another body for every message once its first message carries the rewrite mark', () => {
    const [first, later] = splitFirst(sendTo(['builder-1', 'builder-2']));
    const marked = Send.fromStored(
      Message.fromPrimitives({ ...first.toPrimitives(), rewritten: true }),
      later,
    );
    const content = {
      to: ['builder-1', 'builder-2'] as NonEmptyList<string>,
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Other words.'),
      key: IdempotencyKey.create('note-1'),
    };

    const judged = [
      content,
      { ...content, to: ['builder-1', 'builder-3'] as NonEmptyList<string> },
    ].map((repeat) => judgeRepeat(marked, repeat));

    expect(judged).toEqual([
      'repeated',
      expect.objectContaining({ code: 'idempotency_key_conflict' }),
    ]);
  });
});
