import { describe, expect, it } from 'bun:test';
import { Maybe } from '../../../../shared/domain/Maybe';
import { Message } from '../../../domain/entities/Message';
import { takeBatch } from '../../../domain/services/unreadBatch';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { Body } from '../../../domain/value-objects/Body';
import { Kind } from '../../../domain/value-objects/Kind';

const noteOf = (body: string) =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create('builder-1'),
    kind: Kind.createForFirstMessage('note'),
    body: Body.create(body),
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

  it.todo('takes at most 10 messages, leaving the rest');
  it.todo('stops before the message that would overflow the room, leaving it and every later one');
  it.todo('always takes the first message, even one larger than the room');
  it.todo('takes nothing from no messages');
});
