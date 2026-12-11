import { describe, expect, it } from 'bun:test';
import { Maybe } from '../../../../shared/domain/Maybe';
import { Message } from '../../../domain/entities/Message';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { Body } from '../../../domain/value-objects/Body';
import { IdempotencyKey } from '../../../domain/value-objects/IdempotencyKey';
import { Kind } from '../../../domain/value-objects/Kind';

const sentAt = new Date('2026-12-11T09:30:12.345Z');

const sendFromCoordinator = (kind: string, idempotencyKey = Maybe.none<IdempotencyKey>()) =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create('builder-1'),
    kind: Kind.startingConversation(kind),
    body: Body.create('Build the parser.'),
    sentAt,
    idempotencyKey,
  });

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
        kind: Kind.startingConversation('note'),
        body: Body.create('Note to self.'),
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

  it.todo('is rebuilt from its primitives with every recipient and question state');
  it.todo('was sent or received only by its two agents');
});
