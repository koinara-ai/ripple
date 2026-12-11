import { describe, expect, it } from 'bun:test';
import { Maybe } from '../../../../shared/domain/Maybe';
import { Message } from '../../../domain/entities/Message';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { Body } from '../../../domain/value-objects/Body';
import { Kind } from '../../../domain/value-objects/Kind';
import { MessageId } from '../../../domain/value-objects/MessageId';

const noteTo = (recipient: string) =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create(recipient),
    kind: Kind.startingConversation('note'),
    body: Body.create('Build the parser.'),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

describe('The in-memory message repository', () => {
  it('finds a saved message by its id, and nothing for an id it never saved', async () => {
    const repository = new InMemoryMessageRepository();
    const message = noteTo('builder-1');
    await repository.save(message);

    const [found, unknown] = await Promise.all([
      repository.findById(message.id),
      repository.findById(MessageId.generate()),
    ]);

    expect(found.getOrThrow().toPrimitives()).toEqual(message.toPrimitives());
    expect(unknown.isNone()).toBe(true);
  });

  it.todo("lists a recipient's open messages in commit order, without acknowledged or others'");
  it.todo('lists at most the given number, starting after a given message');
  it.todo('keeps a message in its place in commit order when it is saved again');
  it.todo("counts a recipient's open messages");
});
