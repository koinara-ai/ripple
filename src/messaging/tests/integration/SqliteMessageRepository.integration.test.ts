import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import type { Conversation } from '@/messaging/domain/entities/Conversation';
import { Message, type MessagePrimitives } from '@/messaging/domain/entities/Message';
import { Send } from '@/messaging/domain/entities/Send';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { SearchText } from '@/messaging/domain/value-objects/SearchText';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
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

const acknowledged = (message: Message) =>
  Message.fromPrimitives({ ...message.toPrimitives(), state: 'acknowledged' });

const read = (message: Message) =>
  Message.fromPrimitives({
    ...message.toPrimitives(),
    state: 'read',
    readAt: '2026-12-11T09:31:00.000Z',
  });

const bodiesOf = (messages: Message[]) => messages.map((message) => message.toPrimitives().body);

const replyFrom = (message: Message, replier: string, body: string) =>
  message.reply({
    replier: AgentName.create(replier),
    kind: Kind.create('note'),
    body: Body.create(body),
    sentAt: new Date('2026-12-11T09:31:00.000Z'),
    idempotencyKey: Maybe.none(),
  });

const outlineOf = (conversation: Conversation) => [
  conversation.first().toPrimitives().body,
  conversation.latest().toPrimitives().body,
  conversation.count(),
];

const noteTo = (recipient: string, body = 'Build the parser.') =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage('note'),
    body: Body.create(body),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

const question = (sender: string, recipient: string, body: string) =>
  Message.send({
    sender: AgentName.create(sender),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage('question'),
    body: Body.create(body),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

const withdrawn = (asked: Message) => {
  asked.withdrawBy(AgentName.create('coordinator'));
  return asked;
};

// The answer is stored before the question that names it, as replying does.
const answerAndSave = async (repository: SqliteMessageRepository, asked: Message) => {
  const answer = asked.reply({
    replier: AgentName.create('builder-1'),
    kind: Kind.create('answer'),
    body: Body.create('The fast one.'),
    sentAt: new Date('2026-12-11T09:31:00.000Z'),
    idempotencyKey: Maybe.none(),
  });
  asked.settleBy(answer);
  await repository.save(answer);
  await repository.save(asked);
};

const searchFor = (text: string) =>
  MessageSearch.create({
    agent: builder,
    text: Maybe.some(SearchText.create(text)),
    sender: Maybe.none(),
    kind: Maybe.none(),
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

  it('finds a saved message by its id, and nothing for an id it never saved', async () => {
    const repository = await createRepository();
    const message = noteTo('builder-1');
    await repository.save(message);

    const [found, unknown] = await Promise.all([
      repository.findById(message.id),
      repository.findById(MessageId.generate()),
    ]);

    expect(found.getOrThrow().toPrimitives()).toEqual(message.toPrimitives());
    expect(unknown.isNone()).toBe(true);
  });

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

  it("lists a recipient's open messages in commit order, leaving out acknowledged and others'", async () => {
    const repository = await createRepository();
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
    const repository = await createRepository();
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
    const repository = await createRepository();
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
    const repository = await createRepository();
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

  it('refuses a message to an agent it does not know', async () => {
    const repository = await createRepository();

    const save = repository.save(noteTo('stranger'));

    await expect(save).rejects.toThrow('FOREIGN KEY constraint failed');
  });

  it('finds a message by its sender and idempotency key, and only for that sender', async () => {
    const repository = await createRepository();
    const keyed = Message.send({
      sender: AgentName.create('coordinator'),
      recipient: builder,
      kind: Kind.createForFirstMessage('question'),
      body: Body.create('Which parser?'),
      sentAt: new Date('2026-12-11T09:30:12.345Z'),
      idempotencyKey: Maybe.some(IdempotencyKey.create('q-1')),
    });
    await repository.save(keyed);

    const [found, otherSender, otherKey] = await Promise.all([
      repository.findBySenderAndKey(AgentName.create('coordinator'), IdempotencyKey.create('q-1')),
      repository.findBySenderAndKey(builder, IdempotencyKey.create('q-1')),
      repository.findBySenderAndKey(AgentName.create('coordinator'), IdempotencyKey.create('q-2')),
    ]);

    expect(found.getOrThrow().toPrimitives()).toEqual(keyed.toPrimitives());
    expect(otherSender.isNone()).toBe(true);
    expect(otherKey.isNone()).toBe(true);
  });

  it('finds the later messages of a send by its first message, in commit order and still linked after a later one is saved again, and none for a message sent alone or a later one', async () => {
    const repository = await createRepository();
    const send = Send.create({
      sender: AgentName.create('coordinator'),
      recipients: [
        AgentName.create('builder-1'),
        AgentName.create('builder-2'),
        AgentName.create('builder-3'),
      ],
      kind: Kind.createForFirstMessage('note'),
      body: Body.create('Build the parser.'),
      sentAt: new Date('2026-12-11T09:30:12.345Z'),
      idempotencyKey: Maybe.some(IdempotencyKey.create('n-1')),
    });
    const [first, second, ...others] = send.messages();
    if (second === undefined) {
      throw new Error('The send has later messages.');
    }
    const alone = noteTo('builder-2');
    for (const message of [...send.messages(), alone]) {
      await repository.save(message);
    }
    second.readBy(AgentName.create('builder-2'), new Date('2026-12-11T09:31:00.000Z'));
    await repository.save(second);

    const [ofTheSend, ofAlone, ofLater] = await Promise.all([
      repository.findSentWith(first.id),
      repository.findSentWith(alone.id),
      repository.findSentWith(second.id),
    ]);

    expect(ofTheSend.map((message) => message.toPrimitives())).toEqual(
      [second, ...others].map((message) => message.toPrimitives()),
    );
    expect(ofTheSend.map((message) => message.toPrimitives())).toMatchObject([
      { state: 'read', sentWith: first.id.value },
      { state: 'unread', sentWith: first.id.value },
    ]);
    expect(ofAlone).toEqual([]);
    expect(ofLater).toEqual([]);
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

  it("lists a recipient's oldest unread messages in commit order, at most the given number", async () => {
    const repository = await createRepository();
    const messages = [
      read(noteTo('builder-1', 'already read')),
      noteTo('builder-1', 'first'),
      noteTo('builder-2', 'not yours'),
      acknowledged(noteTo('builder-1', 'handled')),
      noteTo('builder-1', 'second'),
      noteTo('builder-1', 'third'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const unread = await repository.findUnreadMessages(builder, 2);

    expect(bodiesOf(unread)).toEqual(['first', 'second']);
  });

  it("counts a recipient's unread messages", async () => {
    const repository = await createRepository();
    const messages = [
      read(noteTo('builder-1')),
      noteTo('builder-1'),
      noteTo('builder-2'),
      acknowledged(noteTo('builder-1')),
      noteTo('builder-1'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const unread = await repository.countUnreadMessages(builder);

    expect(unread).toBe(2);
  });

  it('lists the messages of one conversation in commit order, at most the given number, after a given message', async () => {
    const repository = await createRepository();
    const handover = noteTo('builder-1', 'handover');
    const other = noteTo('builder-1', 'another conversation');
    const question = replyFrom(handover, 'builder-1', 'question');
    const answer = replyFrom(question, 'coordinator', 'answer');
    const result = replyFrom(handover, 'builder-1', 'result');
    for (const message of [handover, other, question, answer, result]) {
      await repository.save(message);
    }

    const [firstPage, nextPage] = await Promise.all([
      repository.findConversationMessages(handover.id, Maybe.none(), 3),
      repository.findConversationMessages(handover.id, Maybe.some(question.id), 3),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['handover', 'question', 'answer']);
    expect(bodiesOf(nextPage)).toEqual(['answer', 'result']);
  });

  it('lists the messages of every agent in commit order, at most the given number, from the first or after a given message', async () => {
    const repository = await createRepository();
    const handover = noteTo('builder-1', 'handover');
    const other = noteTo('builder-2', 'to another agent');
    const asked = question('builder-1', 'builder-2', 'between builders');
    const reply = replyFrom(handover, 'builder-1', 'reply');
    for (const message of [handover, other, asked, reply]) {
      await repository.save(message);
    }
    await repository.save(read(handover));

    const [firstPage, nextPage] = await Promise.all([
      repository.findMessages(Maybe.none(), 3),
      repository.findMessages(Maybe.some(other.id), 3),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['handover', 'to another agent', 'between builders']);
    expect(bodiesOf(nextPage)).toEqual(['between builders', 'reply']);
  });

  it('lists the latest messages of every agent, at most the given number, oldest first', async () => {
    const repository = await createRepository();
    const handover = noteTo('builder-1', 'handover');
    const messages = [
      handover,
      noteTo('builder-2', 'to another agent'),
      question('builder-1', 'builder-2', 'between builders'),
      replyFrom(handover, 'builder-1', 'reply'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    await repository.save(read(handover));

    const [latest, all] = await Promise.all([
      repository.findLatestMessages(3),
      repository.findLatestMessages(10),
    ]);

    expect(bodiesOf(latest)).toEqual(['to another agent', 'between builders', 'reply']);
    expect(bodiesOf(all)).toEqual(['handover', 'to another agent', 'between builders', 'reply']);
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

  it('lists no message after the newest one', async () => {
    const repository = await createRepository();
    const newest = noteTo('builder-1', 'newest');
    await repository.save(noteTo('builder-2', 'older'));
    await repository.save(newest);

    const after = await repository.findMessages(Maybe.some(newest.id), 10);

    expect(after).toEqual([]);
  });

  it('lists no latest message from an empty store', async () => {
    const repository = await createRepository();

    const latest = await repository.findLatestMessages(10);

    expect(latest).toEqual([]);
  });

  it("lists an agent's conversations with all their messages, latest activity first, at most the given number", async () => {
    const repository = await createRepository();
    const older = noteTo('builder-1', 'older');
    const others = noteTo('builder-2', 'not yours');
    const newer = noteTo('builder-1', 'newer');
    const reply = replyFrom(older, 'builder-1', 'reply to older');
    const latest = noteTo('builder-1', 'latest');
    for (const message of [older, others, newer, reply, latest]) {
      await repository.save(message);
    }

    const conversations = await repository.findConversations(builder, Maybe.none(), 2);

    expect(conversations.map(outlineOf)).toEqual([
      ['latest', 'latest', 1],
      ['older', 'reply to older', 2],
    ]);
  });

  it('lists a conversation the agent only sent in', async () => {
    const repository = await createRepository();
    await repository.save(question('builder-1', 'coordinator', 'Which parser?'));

    const conversations = await repository.findConversations(builder, Maybe.none(), 10);

    expect(conversations.map(outlineOf)).toEqual([['Which parser?', 'Which parser?', 1]]);
  });

  it('lists only the conversations whose latest message was committed before a given message', async () => {
    const repository = await createRepository();
    const older = noteTo('builder-1', 'older');
    const newer = noteTo('builder-1', 'newer');
    const reply = replyFrom(older, 'builder-1', 'reply to older');
    const latest = noteTo('builder-1', 'latest');
    for (const message of [older, newer, reply, latest]) {
      await repository.save(message);
    }

    const conversations = await repository.findConversations(builder, Maybe.some(reply.id), 10);

    expect(conversations.map(outlineOf)).toEqual([['newer', 'newer', 1]]);
  });

  it('lists no conversation again whose latest message came after the given message', async () => {
    const repository = await createRepository();
    const older = noteTo('builder-1', 'older');
    const middle = noteTo('builder-1', 'middle');
    const newer = noteTo('builder-1', 'newer');
    for (const message of [older, middle, newer, replyFrom(older, 'builder-1', 'reply')]) {
      await repository.save(message);
    }

    const conversations = await repository.findConversations(builder, Maybe.some(newer.id), 10);

    expect(conversations.map(outlineOf)).toEqual([['middle', 'middle', 1]]);
  });

  it("counts a conversation's open messages for each of its agents, and tells of a result", async () => {
    const repository = await createRepository();
    const handover = noteTo('builder-1', 'handover');
    const result = handover.reply({
      replier: builder,
      kind: Kind.create('result'),
      body: Body.create('Done.'),
      sentAt: new Date('2026-12-11T09:31:00.000Z'),
      idempotencyKey: Maybe.none(),
    });
    const thanks = replyFrom(result, 'coordinator', 'thanks');
    const messages = [noteTo('builder-1', 'no result'), handover, result, thanks];
    for (const message of [...messages, replyFrom(result, 'coordinator', 'more')]) {
      await repository.save(message);
    }
    await repository.save(acknowledged(thanks));

    const conversations = await repository.findConversations(builder, Maybe.none(), 10);

    expect(
      conversations.map((conversation) => [
        conversation.count(),
        conversation.countOpenFor(builder),
        conversation.countOpenFor(AgentName.create('coordinator')),
        conversation.hasResult(),
      ]),
    ).toEqual([
      [4, 2, 1, true],
      [1, 1, 0, false],
    ]);
  });

  it('lists no conversation before a message never stored', async () => {
    const repository = await createRepository();
    await repository.save(noteTo('builder-1'));

    const conversations = await repository.findConversations(
      builder,
      Maybe.some(noteTo('builder-1').id),
      10,
    );

    expect(conversations).toEqual([]);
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

  it('lists the pending questions an agent asked or was asked, in commit order', async () => {
    const repository = await createRepository();
    const answered = question('coordinator', 'builder-1', 'answered');
    const messages = [
      question('coordinator', 'builder-1', 'asked of builder'),
      noteTo('builder-1', 'a note'),
      question('coordinator', 'builder-2', 'not builder'),
      question('builder-1', 'coordinator', 'asked by builder'),
      answered,
      withdrawn(question('coordinator', 'builder-1', 'withdrawn')),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    await answerAndSave(repository, answered);

    const pending = await repository.findPendingQuestions(builder);

    expect(bodiesOf(pending)).toEqual(['asked of builder', 'asked by builder']);
  });

  it('lists the abandonments an agent did not cause and was not told of, in commit order', async () => {
    const repository = await createRepository();
    const abandon = (asked: Message, abandoning: (message: Message) => void) => {
      abandoning(asked);
      return asked;
    };
    const told = withdrawn(question('coordinator', 'builder-1', 'told'));
    told.tellAbandonmentTo(builder, new Date('2026-12-11T09:32:00.000Z'));
    const messages = [
      withdrawn(question('coordinator', 'builder-1', 'withdrawn from builder')),
      abandon(question('builder-1', 'coordinator', 'withdrawn by builder'), (asked) =>
        asked.withdrawBy(builder),
      ),
      abandon(question('builder-1', 'coordinator', 'coordinator removed'), (asked) =>
        asked.abandonOnRemovalOf(AgentName.create('coordinator')),
      ),
      abandon(question('coordinator', 'builder-1', 'builder removed'), (asked) =>
        asked.abandonOnRemovalOf(builder),
      ),
      told,
      question('coordinator', 'builder-1', 'pending'),
      withdrawn(question('coordinator', 'builder-2', 'not builder')),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const untold = await repository.findUntoldAbandonments(builder);

    expect(bodiesOf(untold)).toEqual(['withdrawn from builder', 'coordinator removed']);
  });

  it('keeps an abandonment told once it is saved again, and lists it untold no more', async () => {
    const repository = await createRepository();
    const asked = withdrawn(question('coordinator', 'builder-1', 'withdrawn'));
    await repository.save(asked);
    asked.tellAbandonmentTo(builder, new Date('2026-12-11T09:32:00.000Z'));

    await repository.save(asked);

    const stored = (await repository.findById(asked.id)).getOrThrow();
    expect(stored.toPrimitives().abandonmentToldAt).toBe('2026-12-11T09:32:00.000Z');
    expect(await repository.findUntoldAbandonments(builder)).toEqual([]);
  });

  it("lists the agent's messages a search matches, newest first, leaving out other pairs'", async () => {
    const repository = await createRepository();
    const messages = [
      noteTo('builder-1', 'Build the parser.'),
      noteTo('builder-2', 'Build the parser too.'),
      noteTo('builder-1', 'Build the lexer.'),
      question('builder-1', 'coordinator', 'Which parser?'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const found = await repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 50);

    expect(bodiesOf(found)).toEqual(['Which parser?', 'Build the parser.']);
  });

  it('lists at most the given number of matches, committed before a given message', async () => {
    const repository = await createRepository();
    const messages = ['first', 'second', 'third', 'fourth'].map((place) =>
      noteTo('builder-1', `The ${place} parser note.`),
    );
    for (const message of messages) {
      await repository.save(message);
    }
    const before = Maybe.some(messages[2]?.id ?? MessageId.generate());

    const [firstPage, nextPage] = await Promise.all([
      repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 2),
      repository.findMatchingMessages(searchFor('parser'), before, 2),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['The fourth parser note.', 'The third parser note.']);
    expect(bodiesOf(nextPage)).toEqual(['The second parser note.', 'The first parser note.']);
  });

  it('narrows a search by sender and kind, with every criterion together', async () => {
    const repository = await createRepository();
    const messages = [
      question('coordinator', 'builder-1', 'Which parser?'),
      noteTo('builder-1', 'Build the parser.'),
      question('builder-1', 'coordinator', 'Which parser format?'),
      question('coordinator', 'builder-1', 'Which lexer?'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    const search = (text: string, sender: string, kind: string) =>
      MessageSearch.create({
        agent: builder,
        text: text === '' ? Maybe.none() : Maybe.some(SearchText.create(text)),
        sender: sender === '' ? Maybe.none() : Maybe.some(AgentName.create(sender)),
        kind: kind === '' ? Maybe.none() : Maybe.some(Kind.create(kind)),
      });

    const [bySender, byKind, together] = await Promise.all([
      repository.findMatchingMessages(search('', 'builder-1', ''), Maybe.none(), 50),
      repository.findMatchingMessages(search('', '', 'note'), Maybe.none(), 50),
      repository.findMatchingMessages(
        search('PARSER', 'coordinator', 'question'),
        Maybe.none(),
        50,
      ),
    ]);

    expect(bodiesOf(bySender)).toEqual(['Which parser format?']);
    expect(bodiesOf(byKind)).toEqual(['Build the parser.']);
    expect(bodiesOf(together)).toEqual(['Which parser?']);
  });

  it('matches search text across case beyond ASCII', async () => {
    const repository = await createRepository();
    await repository.save(noteTo('builder-1', "LE PLAN DE L'ÉCOLE."));

    const found = await repository.findMatchingMessages(searchFor('école'), Maybe.none(), 50);

    expect(bodiesOf(found)).toEqual(["LE PLAN DE L'ÉCOLE."]);
  });

  it('counts only matches toward the limit, skipping newer messages that do not match', async () => {
    const repository = await createRepository();
    const messages = [
      noteTo('builder-1', 'The parser, part A.'),
      noteTo('builder-1', 'The parser, part B.'),
      noteTo('builder-1', 'The lexer, part C.'),
      noteTo('builder-1', 'The lexer, part D.'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const found = await repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 2);

    expect(bodiesOf(found)).toEqual(['The parser, part B.', 'The parser, part A.']);
  });

  it('continues before a cursor with sender and kind, whether or not the cursor matches', async () => {
    const repository = await createRepository();
    const messages = [
      question('coordinator', 'builder-1', 'Which parser first?'),
      question('builder-1', 'coordinator', 'Which parser format?'),
      noteTo('builder-1', 'Build the parser.'),
      question('coordinator', 'builder-1', 'Which parser last?'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    const search = MessageSearch.create({
      agent: builder,
      text: Maybe.some(SearchText.create('parser')),
      sender: Maybe.some(AgentName.create('coordinator')),
      kind: Maybe.some(Kind.create('question')),
    });
    const before = (index: number) => Maybe.some(messages[index]?.id ?? MessageId.generate());

    const [afterMatch, afterNonMatch] = await Promise.all([
      repository.findMatchingMessages(search, before(3), 50),
      repository.findMatchingMessages(search, before(2), 50),
    ]);

    expect(bodiesOf(afterMatch)).toEqual(['Which parser first?']);
    expect(bodiesOf(afterNonMatch)).toEqual(['Which parser first?']);
  });

  it('finds nothing before a cursor that no stored message has', async () => {
    const repository = await createRepository();
    await repository.save(noteTo('builder-1', 'Build the parser.'));
    await repository.save(noteTo('builder-1', 'Test the parser.'));

    const found = await repository.findMatchingMessages(
      searchFor('parser'),
      Maybe.some(MessageId.generate()),
      50,
    );

    expect(found).toEqual([]);
  });

  it('orders sent and received matches together, newest first', async () => {
    const repository = await createRepository();
    const messages = [
      noteTo('builder-1', 'Received parser A.'),
      question('builder-1', 'coordinator', 'Sent parser B?'),
      noteTo('builder-1', 'Received parser C.'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const [all, limited] = await Promise.all([
      repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 50),
      repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 2),
    ]);

    expect(bodiesOf(all)).toEqual(['Received parser C.', 'Sent parser B?', 'Received parser A.']);
    expect(bodiesOf(limited)).toEqual(['Received parser C.', 'Sent parser B?']);
  });
});
