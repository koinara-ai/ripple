import { describe, expect, it } from 'bun:test';
import { AddAgentUseCase } from '../../../application/AddAgentUseCase';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { AgentToken } from '../../../domain/value-objects/AgentToken';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

const createUseCase = () => {
  const agentRepository = new InMemoryAgentRepository();
  return {
    agentRepository,
    addAgent: new AddAgentUseCase(agentRepository, new ImmediateTransaction()),
  };
};

describe('Adding an agent', () => {
  it('registers an active agent and returns its token, keeping only the token hash', async () => {
    const { agentRepository, addAgent } = createUseCase();

    const token = await addAgent.execute('builder-1');

    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({
      name: 'builder-1',
      tokenHash: await AgentToken.create(token).hash(),
      status: 'active',
    });
  });

  it('refuses a name that is already taken', async () => {
    const { addAgent } = createUseCase();
    await addAgent.execute('builder-1');

    const addAgain = addAgent.execute('builder-1');

    await expect(addAgain).rejects.toThrow('already taken');
  });

  it('refuses an invalid agent name before storing anything', async () => {
    const { agentRepository, addAgent } = createUseCase();

    const add = addAgent.execute('Builder');

    await expect(add).rejects.toThrow('is not a valid agent name');
    expect(await agentRepository.findAll()).toEqual([]);
  });
});
