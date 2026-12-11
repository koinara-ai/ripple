import { describe, expect, it } from 'bun:test';
import { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';

describe('Listing agents', () => {
  it('lists every agent by name with its status, never its token hash', async () => {
    const agentRepository = new InMemoryAgentRepository([
      Agent.register(AgentName.create('coordinator'), 'hash-c'),
      Agent.register(AgentName.create('builder-1'), 'hash-b'),
    ]);
    const listAgents = new ListAgentsUseCase(agentRepository, new ImmediateTransaction());

    const agents = await listAgents.execute();

    expect(agents).toEqual([
      { name: 'builder-1', status: 'active' },
      { name: 'coordinator', status: 'active' },
    ]);
  });
});
