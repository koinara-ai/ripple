import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message, type MessagePrimitives } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { messageRepositoryContract } from '@/messaging/tests/contracts/messageRepositoryContract';
import { Maybe } from '@/shared/domain/Maybe';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';

const builder = AgentName.create('builder-1');

let database: Database;

const createRepository = async () => {
  const agents = new SqliteAgentRepository(database);
  for (const name of ['coordinator', 'builder-1', 'builder-2', 'builder-3']) {
    await agents.save(Agent.register(AgentName.create(name), `hash-${name}`));
  }
  return new SqliteMessageRepository(database);
};

const replyFrom = (message: Message, replier: string, body: string) =>
  message.reply({
    replier: AgentName.create(replier),
    kind: Kind.create('note'),
    body: Body.create(body),
    sentAt: new Date('2026-12-11T09:31:00.000Z'),
    idempotencyKey: Maybe.none(),
  });

const noteTo = (recipient: string, body = 'Build the parser.') =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage('note'),
    body: Body.create(body),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

// The plan of every query a lookup runs, one list of steps per query. The watch polls once a
// second, so its reads must seek or walk the table in sequence order, never sort it.
const plansOf = async (lookup: () => Promise<unknown>) => {
  const query = spyOn(database, 'query');
  try {
    await lookup();
    return query.mock.calls.map(([sql]) =>
      database
        .query<{ detail: string }, []>(`explain query plan ${sql}`)
        .all()
        .map(({ detail }) => detail),
    );
  } finally {
    query.mockRestore();
  }
};

describe('The SQLite message repository', () => {
  beforeEach(() => {
    database = new Database(':memory:', { strict: true });
    database.run('pragma foreign_keys = on');
    for (const migration of migrations) {
      database.run(migration);
    }
  });

  afterEach(() => {
    database.close();
  });

  messageRepositoryContract(createRepository);

  it('keeps every recipient state, question state, told abandonment, reply and idempotency key', async () => {
    const repository = await createRepository();
    const first = {
      id: 'msg_3h8j2k5m7n9p1q4r6s8t',
      kind: 'question',
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: 'msg_3h8j2k5m7n9p1q4r6s8t',
      sentAt: '2026-12-11T09:30:12.345Z',
      state: 'acknowledged',
      readAt: '2026-12-11T09:31:00.000Z',
      acknowledgedAt: '2026-12-11T09:32:00.000Z',
      question: { state: 'answered', answer: 'msg_7k2m9x4q8r1t5v3w6y0z' },
      body: 'Which parser?\n\tThe fast one or the small one?',
      idempotencyKey: 'question-1',
    } satisfies MessagePrimitives;
    const stored: MessagePrimitives[] = [
      {
        id: 'msg_7k2m9x4q8r1t5v3w6y0z',
        kind: 'answer',
        sender: 'builder-1',
        recipient: 'coordinator',
        conversation: first.id,
        replyTo: first.id,
        sentAt: '2026-12-11T09:31:30.000Z',
        state: 'read',
        readAt: '2026-12-11T09:31:40.000Z',
        body: 'The fast one.',
      },
      first,
      {
        ...first,
        id: 'msg_0000000000000000000a',
        conversation: 'msg_0000000000000000000a',
        state: 'unread',
        question: { state: 'abandoned', cause: 'withdrawn' },
        abandonmentToldAt: '2026-12-11T09:33:00.000Z',
        idempotencyKey: 'question-2',
      },
      {
        ...first,
        id: 'msg_0000000000000000000b',
        conversation: 'msg_0000000000000000000b',
        state: 'unread',
        question: { state: 'abandoned', cause: 'removed', removed: 'builder-2' },
        idempotencyKey: 'question-3',
      },
    ];
    // The question is stored pending before its answer exists, and answered after, as a reply
    // would find and settle it.
    const pending: MessagePrimitives = {
      ...first,
      state: 'unread',
      question: { state: 'pending' },
    };
    for (const primitives of [pending, ...stored]) {
      await repository.save(Message.fromPrimitives(primitives));
    }

    const found = await Promise.all(
      stored.map(async (primitives) =>
        (await repository.findById(MessageId.create(primitives.id, 'id')))
          .getOrThrow()
          .toPrimitives(),
      ),
    );

    expect(found).toEqual(stored);
  });

  it('refuses a message to an agent it does not know', async () => {
    const repository = await createRepository();

    const save = repository.save(noteTo('stranger'));

    await expect(save).rejects.toThrow('FOREIGN KEY constraint failed');
  });

  it('fails loudly on a stored question state that lacks its detail, rather than inventing one', async () => {
    const repository = await createRepository();
    const question = Message.fromPrimitives({
      ...noteTo('builder-1').toPrimitives(),
      kind: 'question',
      question: { state: 'pending' },
    });
    await repository.save(question);
    database
      .query("update messages set question_state = 'answered' where id = $id")
      .run({ id: question.id.value });

    const find = repository.findById(question.id);

    await expect(find).rejects.toThrow(
      `The stored question state of message ${question.id.value} is incomplete`,
    );
  });

  it('seeks the messages after a cursor by sequence, without a temporary B-tree', async () => {
    const repository = await createRepository();
    const first = noteTo('builder-1', 'first');
    await repository.save(first);

    const [plan] = await plansOf(() => repository.findMessages(Maybe.some(first.id), 10));

    expect(plan).toContain('SEARCH messages USING INTEGER PRIMARY KEY (rowid>?)');
    expect(plan?.filter((step) => step.includes('TEMP B-TREE'))).toEqual([]);
  });

  it('reads the latest messages in sequence order without a temporary B-tree', async () => {
    const repository = await createRepository();

    const plans = await plansOf(() => repository.findLatestMessages(10));

    expect(plans).toEqual([['SCAN messages']]);
  });

  it("lists conversations without scanning the agent's whole history or sorting it", async () => {
    const repository = await createRepository();
    const older = noteTo('builder-1', 'older');
    const latest = noteTo('builder-1', 'latest');
    for (const message of [older, latest, replyFrom(older, 'builder-1', 'reply')]) {
      await repository.save(message);
    }

    const plans = await plansOf(() =>
      repository.findConversations(builder, Maybe.some(latest.id), 10),
    );

    expect(plans.flat().filter((step) => /^SCAN messages$|TEMP B-TREE/.test(step))).toEqual([]);
  });
});
