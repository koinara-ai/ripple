import { describe, expect, it } from 'bun:test';
import { AddAgentUseCase } from '../../../application/AddAgentUseCase';
import { AgentLookupService } from '../../../application/AgentLookupService';
import { AuthenticateAgentUseCase } from '../../../application/AuthenticateAgentUseCase';
import { RemoveAgentUseCase } from '../../../application/RemoveAgentUseCase';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository();
  const transaction = new ImmediateTransaction();
  return {
    agentRepository,
    addAgent: new AddAgentUseCase(agentRepository, transaction),
    authenticateAgent: new AuthenticateAgentUseCase(agentRepository, transaction),
    removeAgent: new RemoveAgentUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      transaction,
    ),
  };
};

describe('Removing an agent', () => {
  it('marks the agent removed and revokes its token at once', async () => {
    const { agentRepository, addAgent, authenticateAgent, removeAgent } = createUseCases();
    const token = await addAgent.execute('builder-1');

    const removal = await removeAgent.execute('builder-1');

    expect(removal).toEqual({ name: 'builder-1', abandoned: 0, already_removed: false });
    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
    await expect(authenticateAgent.execute(token)).rejects.toMatchObject({
      code: 'token_invalid',
    });
  });

  it('succeeds again on a removed agent, saying so and changing nothing', async () => {
    const { agentRepository, addAgent, removeAgent } = createUseCases();
    await addAgent.execute('builder-1');
    await removeAgent.execute('builder-1');

    const removal = await removeAgent.execute('builder-1');

    expect(removal).toEqual({ name: 'builder-1', abandoned: 0, already_removed: true });
    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it('refuses a name that no agent has, well formed or not', async () => {
    const { agentRepository, removeAgent } = createUseCases();

    const refusals = await Promise.all(
      ['nobody', 'Not-A-Name'].map((name) =>
        removeAgent.execute(name).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([{ code: 'agent_unknown' }, { code: 'agent_unknown' }]);
    expect(await agentRepository.findAll()).toEqual([]);
  });
});
