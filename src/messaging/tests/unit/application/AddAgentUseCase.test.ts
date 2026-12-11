import { describe, expect, it } from 'bun:test';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';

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

  it('refuses a name that is already taken and keeps the first agent unchanged', async () => {
    const { agentRepository, addAgent } = createUseCase();
    const firstToken = await addAgent.execute('builder-1');

    const addAgain = addAgent.execute('builder-1');

    await expect(addAgain).rejects.toMatchObject({ code: 'agent_name_taken' });
    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives().tokenHash).toBe(await AgentToken.create(firstToken).hash());
  });

  it('refuses an invalid agent name before storing anything', async () => {
    const { agentRepository, addAgent } = createUseCase();

    const add = addAgent.execute('Builder');

    await expect(add).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'name' },
    });
    expect(await agentRepository.findAll()).toEqual([]);
  });
});
