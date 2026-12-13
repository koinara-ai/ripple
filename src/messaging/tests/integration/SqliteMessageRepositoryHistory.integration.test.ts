import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';

// Issue #130: nothing is deleted (ADR 0004), so an agent's history only grows, and the reads a
// wait makes must cost what its news costs, not what its history costs. Each case records the
// queries a lookup runs for an agent whose whole history is finished, and checks that every one
// goes through indexes that hold none of that history. The history holds every kind of finished
// work, so an index that kept answered questions or told abandonments would hold some of it. The
// plan is read before ANALYZE, which changes the planner's choice, and the index sizes after.

const coordinator = AgentName.create('coordinator');
const veteran = AgentName.create('builder-1');
const longAgo = new Date('2026-12-01T09:30:12.345Z');

let database: Database;
let repository: SqliteMessageRepository;

const sendLongAgo = (sender: AgentName, recipient: AgentName, kind: 'note' | 'question') =>
  Message.send({
    sender,
    recipient,
    kind: Kind.createForFirstMessage(kind),
    ...delivered(Body.create('Done long ago.')),
    sentAt: longAgo,
    idempotencyKey: Maybe.none(),
  });

const handled = (message: Message, recipient: AgentName) => {
  message.acknowledgeBy(recipient, longAgo);
  return message;
};

const note = async (sender: AgentName, recipient: AgentName) => {
  await repository.save(handled(sendLongAgo(sender, recipient, 'note'), recipient));
  return 1;
};

// The answer is stored after its question and before the question names it, as replying does.
const answeredQuestion = async (asker: AgentName, asked: AgentName) => {
  const question = handled(sendLongAgo(asker, asked, 'question'), asked);
  await repository.save(question);
  const answer = question.reply({
    replier: asked,
    kind: Kind.create('answer'),
    ...delivered(Body.create('Settled long ago.')),
    sentAt: longAgo,
    idempotencyKey: Maybe.none(),
  });
  await repository.save(handled(answer, asker));
  question.settleBy(answer);
  await repository.save(question);
  return 2;
};

const toldAbandonment = async (
  asker: AgentName,
  asked: AgentName,
  abandon: (question: Message) => void,
) => {
  const question = handled(sendLongAgo(asker, asked, 'question'), asked);
  abandon(question);
  question.tellAbandonmentTo(veteran, longAgo);
  await repository.save(question);
  return 1;
};

// Every kind of finished work, the veteran on both sides: notes, answered questions, and
// abandonments of both causes that it was told of.
const historyKinds = [
  () => note(coordinator, veteran),
  () => note(veteran, coordinator),
  () => answeredQuestion(coordinator, veteran),
  () => answeredQuestion(veteran, coordinator),
  () => toldAbandonment(coordinator, veteran, (question) => question.withdrawBy(coordinator)),
  () =>
    toldAbandonment(veteran, coordinator, (question) => question.abandonOnRemovalOf(coordinator)),
  () =>
    toldAbandonment(coordinator, veteran, (question) => question.abandonOnRemovalOf(coordinator)),
];

const writeHistory = async () => {
  for (const finishedWork of historyKinds) {
    await finishedWork();
  }
};

// What the history holds: every message handled, two answered questions and three told
// abandonments. Without it every weakened index would pass.
const finishedHistory = { messages: 9, acknowledged: 9, answered: 2, toldAbandonments: 3 };

const storedHistory = () =>
  database
    .query<typeof finishedHistory, []>(
      `select count(*) as messages,
         count(*) filter (where state = 'acknowledged') as acknowledged,
         count(*) filter (where question_state = 'answered') as answered,
         count(*) filter (where question_state = 'abandoned' and abandonment_told_at is not null)
           as toldAbandonments
       from messages`,
    )
    .get();

// Every query a lookup runs, as the repository prepares it, through query or prepare. A spy on
// the database, which is not a port of the application: the plans can only be read from the SQL
// the adapter sends.
const queriesOf = async (lookup: () => Promise<unknown>) => {
  const query = spyOn(database, 'query');
  const prepare = spyOn(database, 'prepare');
  try {
    await lookup();
    return [...query.mock.calls, ...prepare.mock.calls].map(([sql]) => sql);
  } finally {
    query.mockRestore();
    prepare.mockRestore();
  }
};

// A search by id finds one row whatever the history holds; every other search or scan names the
// index it goes through, or none.
const indexesSearchedBy = (sql: string) =>
  database
    .query<{ detail: string }, []>(`explain query plan ${sql}`)
    .all()
    .map(({ detail }) => detail)
    .filter((detail) => /^(SEARCH|SCAN) /.test(detail) && !detail.endsWith('(id=?)'))
    .map((detail) => /USING (?:COVERING )?INDEX (\w+)/.exec(detail)?.[1] ?? `no index: ${detail}`);

// The rows of an index, as ANALYZE counts them: the first number of its sqlite_stat1 row. ANALYZE
// writes a row even for an empty partial index, so a missing row means it was never analysed.
const rowsOf = (index: string) => {
  const stat = database
    .query<{ stat: string }, { index: string }>('select stat from sqlite_stat1 where idx = $index')
    .get({ index })?.stat;
  if (stat === undefined) {
    throw new Error(`${index} has no sqlite_stat1 row: it was never analysed`);
  }
  return Number(stat.split(' ')[0]);
};

// Which indexes a lookup's queries search, read from their plans before ANALYZE (which changes
// the planner's choice), and how many rows of the finished history those indexes hold after it.
// The test does not pin which index the planner picks, only that it picks one that holds no
// history.
const historyHeldBy = async (lookup: () => Promise<unknown>) => {
  const queries = await queriesOf(lookup);
  const searches = queries.map(indexesSearchedBy);
  const indexes = [...new Set(searches.flat())];
  const unindexed = indexes.filter((index) => index.startsWith('no index'));
  database.run('analyze');
  return {
    queries: queries.length,
    queriesWithoutAnIndex: searches.filter((searched) => searched.length === 0).length,
    unindexed,
    historyRows: indexes
      .filter((index) => !unindexed.includes(index))
      .reduce((rows, index) => rows + rowsOf(index), 0),
  };
};

const noHistoryIn = (queries: number) => ({
  queries,
  queriesWithoutAnIndex: 0,
  unindexed: [],
  historyRows: 0,
});

describe('The SQLite message repository, for an agent whose history is finished', () => {
  beforeEach(async () => {
    database = new Database(':memory:', { strict: true });
    database.run('pragma foreign_keys = on');
    for (const migration of migrations) {
      database.run(migration);
    }
    const agents = new SqliteAgentRepository(database);
    for (const name of [coordinator, veteran]) {
      await agents.save(Agent.register(name, `hash-${name.value}`));
    }
    repository = new SqliteMessageRepository(database);
    await writeHistory();
    expect(storedHistory()).toEqual(finishedHistory);
  });

  afterEach(() => {
    database.close();
  });

  it("finds and counts an agent's unread messages through indexes that hold none of its history", async () => {
    const lookup = async () => {
      await repository.findUnreadMessages(veteran, 10);
      await repository.countUnreadMessages(veteran);
    };

    const held = await historyHeldBy(lookup);

    expect(held).toEqual(noHistoryIn(2));
  });
  it("lists and counts an agent's open messages through indexes that hold none of its history", async () => {
    const lookup = async () => {
      await repository.findOpenMessages(veteran, Maybe.none(), 100);
      await repository.countOpenMessages(veteran);
    };

    const held = await historyHeldBy(lookup);

    expect(held).toEqual(noHistoryIn(2));
  });
  it("lists an agent's pending questions through indexes that hold none of its history", async () => {
    const held = await historyHeldBy(() => repository.findPendingQuestions(veteran));

    expect(held).toEqual(noHistoryIn(1));
  });
  it("lists an agent's untold abandonments through indexes that hold none of its history", async () => {
    const held = await historyHeldBy(() => repository.findUntoldAbandonments(veteran));

    expect(held).toEqual(noHistoryIn(1));
  });
});
