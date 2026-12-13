import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Refusal } from '@/messaging/domain/entities/Refusal';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { refusalRepositoryContract } from '@/messaging/tests/contracts/refusalRepositoryContract';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';

let database: Database;

const createRepository = async () => {
  const agents = new SqliteAgentRepository(database);
  for (const name of ['coordinator', 'builder-1', 'builder-2']) {
    await agents.save(Agent.register(AgentName.create(name), `hash-${name}`));
  }
  return new SqliteRefusalRepository(database);
};

describe('The SQLite refusal repository', () => {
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

  refusalRepositoryContract(createRepository);

  it('stores a record with its pair, time and hook, and no body', async () => {
    const repository = await createRepository();
    const refusal = Refusal.record({
      sender: AgentName.create('coordinator'),
      recipient: AgentName.create('builder-1'),
      refusedAt: new Date('2026-12-13T10:00:00.000Z'),
      hook: HookName.fromPrimitives('scan'),
    });

    await repository.save(refusal);

    expect(database.query('select * from refusals').all()).toEqual([
      {
        id: refusal.id.value,
        sender: 'coordinator',
        recipient: 'builder-1',
        refused_at: '2026-12-13T10:00:00.000Z',
        hook: 'scan',
      },
    ]);
  });

  it('counts a pair through its index, both ways, without a temporary B-tree', async () => {
    const repository = await createRepository();
    const query = spyOn(database, 'query');

    await repository.countBetween(
      AgentName.create('coordinator'),
      AgentName.create('builder-1'),
      new Date('2026-12-13T10:00:00.000Z'),
    );
    const plans = query.mock.calls.map(([sql]) =>
      database
        .query<{ detail: string }, []>(`explain query plan ${sql}`)
        .all()
        .map(({ detail }) => detail),
    );
    query.mockRestore();

    expect(plans).toEqual([
      [
        'SCAN CONSTANT ROW',
        'SCALAR SUBQUERY 1',
        'SEARCH refusals USING COVERING INDEX refusals_by_pair (sender=? AND recipient=? AND refused_at>?)',
        'SCALAR SUBQUERY 2',
        'SEARCH refusals USING COVERING INDEX refusals_by_pair (sender=? AND recipient=? AND refused_at>?)',
      ],
    ]);
  });

  it('refuses a record naming an agent it does not know, storing nothing', async () => {
    const repository = await createRepository();
    const refusal = Refusal.record({
      sender: AgentName.create('coordinator'),
      recipient: AgentName.create('stranger'),
      refusedAt: new Date('2026-12-13T10:00:00.000Z'),
      hook: HookName.fromPrimitives('scan'),
    });

    const save = repository.save(refusal);

    await expect(save).rejects.toThrow('FOREIGN KEY constraint failed');
    expect(database.query('select * from refusals').all()).toEqual([]);
  });
});
