import { describe, expect, it } from 'bun:test';
import { ListAgentsUseCase } from '../../../application/ListAgentsUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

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
