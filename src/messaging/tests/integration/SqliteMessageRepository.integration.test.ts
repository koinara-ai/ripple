import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message, type MessagePrimitives } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { messageRepositoryContract } from '@/messaging/tests/contracts/messageRepositoryContract';
import { delivered, leftUnchanged } from '@/messaging/tests/unit/domain/delivered';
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
    ...delivered(Body.create(body)),
    sentAt: new Date('2026-12-11T09:31:00.000Z'),
    idempotencyKey: Maybe.none(),
  });

const noteTo = (recipient: string, body = 'Build the parser.') =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage('note'),
    ...delivered(Body.create(body)),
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

  it('keeps every hold, trust mark, sender copy and rewrite mark through an insert and an update', async () => {
    const repository = await createRepository();
    const stored = Message.fromPrimitives({
      ...noteTo('builder-1').toPrimitives(),
      kind: 'question',
      question: { state: 'pending' },
      hold: {
        state: 'held',
        hook: 'loop-guard',
        reason: 'Loop.',
        tellSender: true,
        hooksRun: ['loop-guard'],
      },
      trust: 'untrusted',
      senderBody: 'Build the parser, with the token.',
      rewritten: true,
    });
    const asStored = stored.toPrimitives();
    await repository.save(stored);
    const inserted = (await repository.findById(stored.id)).getOrThrow().toPrimitives();
    stored.tellHoldTo(AgentName.create('coordinator'), new Date('2026-12-11T09:31:00.000Z'));
    stored.reject([HookName.fromPrimitives('scan')]);
    stored.tellRejectionTo(AgentName.create('coordinator'), new Date('2026-12-11T09:40:00.000Z'));

    await repository.save(stored);

    const updated = (await repository.findById(stored.id)).getOrThrow().toPrimitives();
    expect(inserted).toEqual(asStored);
    expect(inserted).toMatchObject({
      hold: { state: 'held', hooksRun: ['loop-guard'] },
      trust: 'untrusted',
      senderBody: 'Build the parser, with the token.',
      rewritten: true,
    });
    expect(updated).toEqual(stored.toPrimitives());
    expect(updated).toMatchObject({
      question: { state: 'abandoned', cause: 'rejected' },
      hold: {
        state: 'rejected',
        tellSender: true,
        hooksRun: ['loop-guard', 'scan'],
        heldToldAt: '2026-12-11T09:31:00.000Z',
        rejectionToldAt: '2026-12-11T09:40:00.000Z',
      },
    });
  });

  it('replaces the hook, reason and tell_sender of a hold saved again', async () => {
    const repository = await createRepository();
    const stored = Message.fromPrimitives({
      ...noteTo('builder-1').toPrimitives(),
      hold: {
        state: 'held',
        hook: 'loop-guard',
        reason: 'Loop.',
        tellSender: true,
        hooksRun: ['loop-guard'],
        heldToldAt: '2026-12-11T09:31:00.000Z',
      },
    });
    await repository.save(stored);
    stored.holdAgain({
      hook: HookName.fromPrimitives('scan'),
      reason: Reason.parse('Injection.').getOrThrow(),
      tellSender: false,
      hooksRun: [HookName.fromPrimitives('scan')],
      left: leftUnchanged,
    });

    await repository.save(stored);

    const found = (await repository.findById(stored.id)).getOrThrow().toPrimitives();
    expect(found.hold).toEqual({
      state: 'held',
      hook: 'scan',
      reason: 'Injection.',
      tellSender: false,
      hooksRun: ['loop-guard', 'scan'],
    });
  });

  it('keeps the held answer of a pending question, and forgets it once released', async () => {
    const repository = await createRepository();
    const question = Message.fromPrimitives({
      ...noteTo('builder-1').toPrimitives(),
      kind: 'question',
      question: { state: 'pending' },
    });
    const answer = question.reply({
      replier: builder,
      kind: Kind.create('answer'),
      ...delivered(Body.create('The fast one.')),
      initialState: {
        state: 'held',
        hook: HookName.fromPrimitives('scan'),
        reason: Reason.parse('Wait.').getOrThrow(),
        tellSender: false,
        hooksRun: [HookName.fromPrimitives('scan')],
      },
      sentAt: new Date('2026-12-11T09:31:00.000Z'),
      idempotencyKey: Maybe.none(),
    });
    await repository.save(question);
    question.settleBy(answer);
    await repository.save(answer);
    await repository.save(question);
    const held = (await repository.findById(question.id)).getOrThrow().toPrimitives();
    question.settleByReleased(answer);

    await repository.save(question);

    const released = (await repository.findById(question.id)).getOrThrow().toPrimitives();
    expect(held).toMatchObject({ question: { state: 'pending' }, heldAnswer: answer.id.value });
    expect(released.question).toEqual({ state: 'answered', answer: answer.id.value });
    expect(released).not.toHaveProperty('heldAnswer');
  });

  it('keeps the rewrite mark as it was saved last, set or not', async () => {
    const repository = await createRepository();
    const unmarked = noteTo('builder-1');
    await repository.save(unmarked);
    const marked = Message.fromPrimitives({ ...unmarked.toPrimitives(), rewritten: true });

    await repository.save(marked);
    const afterMark = (await repository.findById(unmarked.id)).getOrThrow().toPrimitives();
    await repository.save(unmarked);
    const afterUnmark = (await repository.findById(unmarked.id)).getOrThrow().toPrimitives();

    expect(afterMark.rewritten).toBe(true);
    expect(afterUnmark.rewritten).toBeUndefined();
  });

  it('reads a message stored before hooks back with no hold, trust, sender copy or rewrite mark', async () => {
    const repository = await createRepository();
    const message = noteTo('builder-1');
    database
      .query(
        `insert into messages (id, kind, sender, recipient, conversation, sent_at, state, body)
         values ($id, 'note', 'coordinator', 'builder-1', $id, '2026-12-11T09:30:12.345Z',
           'unread', 'Build it.')`,
      )
      .run({ id: message.id.value });

    const found = (await repository.findById(message.id)).getOrThrow().toPrimitives();

    expect(Object.keys(found)).not.toContain('hold');
    expect(found).toEqual({
      id: message.id.value,
      kind: 'note',
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: message.id.value,
      sentAt: '2026-12-11T09:30:12.345Z',
      state: 'unread',
      body: 'Build it.',
    });
  });

  it.each(['hold_hook', 'hold_reason', 'hold_tells_sender', 'hooks_run'])(
    'fails loudly on a stored hold without its %s, rather than inventing one',
    async (column) => {
      const repository = await createRepository();
      const message = Message.fromPrimitives({
        ...noteTo('builder-1').toPrimitives(),
        hold: {
          state: 'held',
          hook: 'loop-guard',
          reason: 'Loop.',
          tellSender: true,
          hooksRun: [],
        },
      });
      await repository.save(message);
      database
        .query(`update messages set ${column} = null where id = $id`)
        .run({ id: message.id.value });

      const find = repository.findById(message.id);

      await expect(find).rejects.toThrow(
        `The stored hold of message ${message.id.value} is incomplete`,
      );
    },
  );

  it('pages the held messages through their partial index, with and without a cursor', async () => {
    const repository = await createRepository();
    const first = noteTo('builder-1');
    await repository.save(first);

    const plans = [
      ...(await plansOf(() => repository.findHeld(Maybe.none(), 100))),
      ...(await plansOf(() => repository.findHeld(Maybe.some(first.id), 100))),
    ];

    expect(plans.map((plan) => plan.filter((step) => step.includes('messages_held')))).toEqual([
      ['SEARCH messages USING INDEX messages_held (sequence>?)'],
      ['SEARCH messages USING INDEX messages_held (sequence>?)'],
    ]);
    expect(plans.flat().filter((step) => step.includes('TEMP B-TREE'))).toEqual([]);
  });

  it("reads a sender's untold holds through their partial index, without a temporary B-tree", async () => {
    const repository = await createRepository();

    const coordinator = AgentName.create('coordinator');

    const plans = [
      ...(await plansOf(() => repository.findUntoldHolds(coordinator, 300))),
      ...(await plansOf(() => repository.countUntoldHolds(coordinator))),
    ];

    expect(plans).toEqual([
      ['SEARCH messages USING INDEX messages_untold_holds (sender=?)'],
      ['SEARCH messages USING INDEX messages_untold_holds (sender=?)'],
    ]);
  });

  it('counts the messages of a pair through its index, both ways, without a temporary B-tree', async () => {
    const repository = await createRepository();

    const plans = await plansOf(() =>
      repository.countMessagesBetween(
        AgentName.create('coordinator'),
        builder,
        new Date('2026-12-11T09:30:12.345Z'),
      ),
    );

    expect(plans).toEqual([
      [
        'SCAN CONSTANT ROW',
        'SCALAR SUBQUERY 1',
        'SEARCH messages USING COVERING INDEX messages_by_pair (sender=? AND recipient=? AND sent_at>?)',
        'SCALAR SUBQUERY 2',
        'SEARCH messages USING COVERING INDEX messages_by_pair (sender=? AND recipient=? AND sent_at>?)',
      ],
    ]);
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

  it('merges the search through both agent indexes, newest first, without a sort or a scan', async () => {
    const repository = await createRepository();
    const search = MessageSearch.create({
      agent: builder,
      text: Maybe.none(),
      sender: Maybe.none(),
      kind: Maybe.some(Kind.create('note')),
    });

    const plans = await plansOf(() => repository.findMatchingMessages(search, Maybe.none(), 10));

    expect(plans).toEqual([
      [
        'MERGE (UNION ALL)',
        'LEFT',
        'SEARCH messages USING INDEX messages_by_sender (sender=?)',
        'RIGHT',
        'SEARCH messages USING INDEX messages_by_recipient (recipient=?)',
      ],
    ]);
  });

  it('seeks the search to its cursor in both agent indexes', async () => {
    const repository = await createRepository();
    const first = noteTo('builder-1');
    await repository.save(first);
    const search = MessageSearch.create({
      agent: builder,
      text: Maybe.none(),
      sender: Maybe.none(),
      kind: Maybe.some(Kind.create('note')),
    });

    const plans = await plansOf(() =>
      repository.findMatchingMessages(search, Maybe.some(first.id), 10),
    );

    expect(plans.flat().filter((step) => step.startsWith('SEARCH messages USING INDEX'))).toEqual([
      'SEARCH messages USING INDEX messages_by_sender (sender=? AND sequence<?)',
      'SEARCH messages USING INDEX messages_by_recipient (recipient=? AND sequence<?)',
    ]);
    expect(plans.flat().filter((step) => /^SCAN messages$|TEMP B-TREE/.test(step))).toEqual([]);
  });

  it('walks the conversations of an agent through both indexes, seeking to the cursor when given', async () => {
    const repository = await createRepository();
    const first = noteTo('builder-1');
    await repository.save(first);
    const walk = [
      'MERGE (UNION ALL)',
      'LEFT',
      'SEARCH messages USING INDEX messages_by_sender (sender=? AND sequence<?)',
      'RIGHT',
      'SEARCH messages USING INDEX messages_by_recipient (recipient=? AND sequence<?)',
    ];

    const [withoutCursor] = await plansOf(() =>
      repository.findConversations(builder, Maybe.none(), 10),
    );
    const plans = await plansOf(() =>
      repository.findConversations(builder, Maybe.some(first.id), 10),
    );

    expect(withoutCursor).toEqual(walk);
    expect(plans[1]).toEqual(walk);
  });
});
