import { describe, expect, it } from 'bun:test';
import { Maybe } from '../../../../shared/domain/Maybe';
import { Message } from '../../../domain/entities/Message';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { Body } from '../../../domain/value-objects/Body';
import { Kind } from '../../../domain/value-objects/Kind';
import { MessageId } from '../../../domain/value-objects/MessageId';

const builder = AgentName.create('builder-1');

const noteTo = (recipient: string, body = 'Build the parser.') =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create(recipient),
    kind: Kind.startingConversation('note'),
    body: Body.create(body),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

const acknowledged = (message: Message) =>
  Message.fromPrimitives({ ...message.toPrimitives(), state: 'acknowledged' });

const bodiesOf = (messages: Message[]) => messages.map((message) => message.toPrimitives().body);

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

  it("lists a recipient's open messages in commit order, leaving out acknowledged and others'", async () => {
    const repository = new InMemoryMessageRepository();
    const messages = [
      noteTo('builder-1', 'first'),
      noteTo('builder-2', 'not yours'),
      acknowledged(noteTo('builder-1', 'handled')),
      noteTo('builder-1', 'second'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const open = await repository.findOpenMessages(builder, Maybe.none(), 100);

    expect(bodiesOf(open)).toEqual(['first', 'second']);
  });

  it('lists at most the given number, starting after a given message of any agent', async () => {
    const repository = new InMemoryMessageRepository();
    const messages = [
      noteTo('builder-1', 'first'),
      noteTo('builder-2', 'cursor'),
      noteTo('builder-1', 'second'),
      noteTo('builder-1', 'third'),
      noteTo('builder-1', 'fourth'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    const after = Maybe.some(messages[1]?.id ?? MessageId.generate());

    const [firstPage, nextPage] = await Promise.all([
      repository.findOpenMessages(builder, Maybe.none(), 2),
      repository.findOpenMessages(builder, after, 2),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['first', 'second']);
    expect(bodiesOf(nextPage)).toEqual(['second', 'third']);
  });

  it('replaces the state of a message saved again, keeping its place in commit order', async () => {
    const repository = new InMemoryMessageRepository();
    const [first, second] = [noteTo('builder-1', 'first'), noteTo('builder-1', 'second')];
    await repository.save(first);
    await repository.save(second);
    const read = Message.fromPrimitives({
      ...first.toPrimitives(),
      state: 'read',
      readAt: '2026-12-11T09:31:00.000Z',
    });

    await repository.save(read);

    const open = await repository.findOpenMessages(builder, Maybe.none(), 100);
    expect(open.map((message) => message.toPrimitives())).toEqual([
      read.toPrimitives(),
      second.toPrimitives(),
    ]);
  });

  it("counts a recipient's open messages", async () => {
    const repository = new InMemoryMessageRepository();
    const messages = [
      noteTo('builder-1'),
      noteTo('builder-2'),
      acknowledged(noteTo('builder-1')),
      noteTo('builder-1'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const open = await repository.countOpenMessages(builder);

    expect(open).toBe(2);
  });
});
