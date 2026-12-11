import { describe, expect, it } from 'bun:test';
import { Send, type SendContent } from '@/messaging/domain/entities/Send';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { Maybe } from '@/shared/domain/Maybe';
import type { NonEmptyList } from '@/shared/domain/NonEmptyList';

const sentAt = new Date('2026-12-11T09:30:12.345Z');

const sendTo = (recipients: NonEmptyList<string>, kind = 'note') => {
  const [first, ...others] = recipients;
  return Send.create({
    sender: AgentName.create('coordinator'),
    recipients: [AgentName.create(first), ...others.map((name) => AgentName.create(name))],
    kind: Kind.createForFirstMessage(kind),
    body: Body.create('Build the parser.'),
    sentAt,
    idempotencyKey: Maybe.some(IdempotencyKey.create('note-1')),
  });
};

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
      recipients: [AgentName.create('builder-1')],
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Build the parser.'),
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
