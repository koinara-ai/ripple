import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';

describe('The in-memory agent repository', () => {
  it('finds a saved agent by its name and by its token hash', async () => {
    const repository = new InMemoryAgentRepository();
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
    const repository = new InMemoryAgentRepository();

    const [byName, byHash] = await Promise.all([
      repository.findByName(AgentName.create('nobody')),
      repository.findByTokenHash('unknown'),
    ]);

    expect(byName.isNone()).toBe(true);
    expect(byHash.isNone()).toBe(true);
  });

  it('lists every agent in name order', async () => {
    const repository = new InMemoryAgentRepository([
      Agent.register(AgentName.create('coordinator'), 'hash-c'),
      Agent.register(AgentName.create('builder-1'), 'hash-b'),
    ]);

    const agents = await repository.findAll();

    expect(agents.map((agent) => agent.toPrimitives().name)).toEqual(['builder-1', 'coordinator']);
  });
});
