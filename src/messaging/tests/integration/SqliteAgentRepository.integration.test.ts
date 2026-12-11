import { Database } from 'bun:sqlite';
import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';

const createRepository = () => {
  const database = new Database(':memory:', { strict: true });
  for (const migration of migrations) {
    database.run(migration);
  }
  return new SqliteAgentRepository(database);
};

describe('The SQLite agent repository', () => {
  it('finds a saved agent by its name and by its token hash', async () => {
    const repository = createRepository();
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');
    await repository.save(agent);

    const [byName, byHash] = await Promise.all([
      repository.findByName(AgentName.create('builder-1')),
      repository.findByTokenHash('hash-1'),
    ]);

    expect(byName.getOrThrow().toPrimitives()).toEqual(agent.toPrimitives());
    expect(byHash.getOrThrow().toPrimitives()).toEqual(agent.toPrimitives());
  });

  it('finds nothing for an unknown name or token hash', async () => {
    const repository = createRepository();

    const [byName, byHash] = await Promise.all([
      repository.findByName(AgentName.create('nobody')),
      repository.findByTokenHash('unknown'),
    ]);

    expect(byName.isNone()).toBe(true);
    expect(byHash.isNone()).toBe(true);
  });

  it('lists every agent in name order', async () => {
    const repository = createRepository();
    await repository.save(Agent.register(AgentName.create('coordinator'), 'hash-c'));
    await repository.save(Agent.register(AgentName.create('builder-1'), 'hash-b'));

    const agents = await repository.findAll();

    expect(agents.map((agent) => agent.toPrimitives().name)).toEqual(['builder-1', 'coordinator']);
  });

  it('saves an agent again by replacing its stored state', async () => {
    const repository = createRepository();
    await repository.save(Agent.register(AgentName.create('builder-1'), 'old-hash'));

    await repository.save(
      Agent.fromPrimitives(AgentName.create('builder-1'), {
        tokenHash: 'new-hash',
        status: 'removed',
      }),
    );

    const stored = (await repository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({
      name: 'builder-1',
      tokenHash: 'new-hash',
      status: 'removed',
    });
  });

  it('keeps removed agents without a token hash, so an old hash finds nobody', async () => {
    const repository = createRepository();
    const removed = ['builder-1', 'builder-2'].map((name) => {
      const agent = Agent.register(AgentName.create(name), `hash-${name}`);
      agent.remove();
      return agent;
    });

    await Promise.all(removed.map((agent) => repository.save(agent)));

    const agents = await repository.findAll();
    expect(agents.map((agent) => agent.toPrimitives())).toEqual([
      { name: 'builder-1', status: 'removed' },
      { name: 'builder-2', status: 'removed' },
    ]);
    expect((await repository.findByTokenHash('hash-builder-1')).isNone()).toBe(true);
  });
});
