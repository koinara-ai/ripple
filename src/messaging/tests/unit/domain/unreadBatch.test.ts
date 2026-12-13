import { describe, expect, it } from 'bun:test';
import { Message } from '@/messaging/domain/entities/Message';
import { takeBatch, takeWithin } from '@/messaging/domain/services/unreadBatch';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';

const noteOf = (body: string) =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create('builder-1'),
    kind: Kind.createForFirstMessage('note'),
    ...delivered(Body.create(body)),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

const sizeOfBody = (message: Message) => message.toPrimitives().body.length;

const bodiesOf = (messages: Message[]) => messages.map((message) => message.toPrimitives().body);

describe('The unread batch', () => {
  it('takes every message, in the order given, when they fit the room', () => {
    const messages = ['first', 'second', 'third'].map(noteOf);

    const batch = takeBatch(messages, 100, sizeOfBody);

    expect(bodiesOf(batch.taken)).toEqual(['first', 'second', 'third']);
    expect(batch.left).toEqual([]);
  });

  it('takes at most 10 messages, leaving the rest', () => {
    const messages = Array.from({ length: 12 }, (_, position) => noteOf(`note ${position + 1}`));

    const batch = takeBatch(messages, 50_000, sizeOfBody);

    expect(bodiesOf(batch.taken)).toEqual(bodiesOf(messages.slice(0, 10)));
    expect(bodiesOf(batch.left)).toEqual(['note 11', 'note 12']);
  });

  it('stops before the message that would overflow the room, leaving it and every later one', () => {
    const messages = ['x'.repeat(40), 'x'.repeat(40), 'x'.repeat(30), 'x'].map(noteOf);

    const batch = takeBatch(messages, 100, sizeOfBody);

    expect(batch.taken).toEqual(messages.slice(0, 2));
    expect(batch.left).toEqual(messages.slice(2));
  });

  it('always takes the first message, even one larger than the room', () => {
    const messages = ['x'.repeat(150), 'x'].map(noteOf);

    const batch = takeBatch(messages, 100, sizeOfBody);

    expect(batch.taken).toEqual(messages.slice(0, 1));
    expect(batch.left).toEqual(messages.slice(1));
  });

  it('takes nothing from no messages', () => {
    const batch = takeBatch([], 100, sizeOfBody);

    expect(batch).toEqual({ taken: [], left: [] });
  });

  it('takes a message that fills the room exactly', () => {
    const messages = ['x'.repeat(60), 'x'.repeat(40), 'x'].map(noteOf);

    const batch = takeBatch(messages, 100, sizeOfBody);

    expect(batch.taken).toEqual(messages.slice(0, 2));
    expect(batch.left).toEqual(messages.slice(2));
  });
});

describe('Taking within a room', () => {
  it('takes the messages that fit, in order, with no limit of count', () => {
    const messages = Array.from({ length: 12 }, (_, index) => noteOf(String(index % 10)));

    const taken = takeWithin(messages, 12, sizeOfBody);

    expect(taken).toHaveLength(12);
  });

  it('stops at the first message that does not fit, sizing none behind it', () => {
    const messages = ['aa', 'bbbb', 'c', 'd'].map(noteOf);
    const sized: string[] = [];
    const sizeOf = (message: Message) => {
      sized.push(message.toPrimitives().body);
      return sizeOfBody(message);
    };

    const taken = takeWithin(messages, 3, sizeOf);

    expect(bodiesOf(taken)).toEqual(['aa']);
    expect(sized).toEqual(['aa', 'bbbb']);
  });

  it('always takes the first message, even when it alone passes the room', () => {
    expect(bodiesOf(takeWithin(['too long', 'x'].map(noteOf), 2, sizeOfBody))).toEqual([
      'too long',
    ]);
    expect(takeWithin([], 2, sizeOfBody)).toEqual([]);
  });
});
