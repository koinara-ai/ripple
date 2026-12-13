import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import {
  contactAgents,
  contactRepositoryContract,
} from '@/messaging/tests/contracts/contactRepositoryContract';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';

let database: Database;

const createRepositories = async () => {
  const agents = new SqliteAgentRepository(database);
  for (const name of contactAgents) {
    await agents.save(Agent.register(AgentName.create(name), `hash-${name}`));
  }
  return { contacts: new SqliteContactRepository(database), agents };
};

// The plan of every query a lookup runs, one list of steps per query.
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

describe('The SQLite contact repository', () => {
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

  contactRepositoryContract(createRepositories);

  // Every send and every agents call reads contacts, so each read seeks or walks the primary key in
  // order, and the replace finds both sides of the agent's pairs through an index, never a sort.
  it('reads and replaces contacts and scoped agents through primary keys and the contact index', async () => {
    const { contacts } = await createRepositories();
    const lead = AgentName.create('lead-7');

    const plans = [
      await plansOf(() => contacts.findContacts(lead)),
      await plansOf(() => contacts.findScoped()),
      await plansOf(() => contacts.isScoped(lead)),
      (await plansOf(() => contacts.replace(lead, [AgentName.create('impl-7')])))[0],
    ];

    expect(plans).toEqual([
      [['SEARCH contacts USING PRIMARY KEY (agent=?)']],
      [['SCAN scoped_agents']],
      [['SEARCH scoped_agents USING PRIMARY KEY (agent=?)']],
      [
        'MULTI-INDEX OR',
        'INDEX 1',
        'SEARCH contacts USING PRIMARY KEY (agent=?)',
        'INDEX 2',
        'SEARCH contacts USING COVERING INDEX contacts_by_contact (contact=?)',
      ],
    ]);
  });

  it('refuses a pair of an agent with itself, and a pair or a scoped agent naming no agent', async () => {
    await createRepositories();
    const writes = [
      "insert into contacts (agent, contact) values ('lead-7', 'lead-7')",
      "insert into contacts (agent, contact) values ('lead-7', 'nobody')",
      "insert into scoped_agents (agent) values ('nobody')",
    ];

    const outcomes = writes.map((sql) => {
      try {
        database.run(sql);
        return 'stored';
      } catch (error) {
        return String(error);
      }
    });

    expect(outcomes).toEqual([
      expect.stringContaining('CHECK constraint failed'),
      expect.stringContaining('FOREIGN KEY constraint failed'),
      expect.stringContaining('FOREIGN KEY constraint failed'),
    ]);
    expect(database.query('select count(*) as count from contacts').get()).toEqual({ count: 0 });
  });
});
