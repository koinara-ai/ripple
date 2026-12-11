import { describe, expect, it, spyOn } from 'bun:test';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { AuthenticateAgentUseCase } from '@/messaging/application/AuthenticateAgentUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';

const createUseCases = (agentRepository = new InMemoryAgentRepository()) => {
  const transaction = new ImmediateTransaction();
  return {
    addAgent: new AddAgentUseCase(agentRepository, transaction),
    authenticateAgent: new AuthenticateAgentUseCase(agentRepository, transaction),
  };
};

describe('Authenticating an agent', () => {
  it('names the active agent that holds the presented token', async () => {
    const { addAgent, authenticateAgent } = createUseCases();
    const token = await addAgent.execute('builder-1');

    const name = await authenticateAgent.execute(token);

    expect(name).toBe('builder-1');
  });

  it('refuses a token that no agent holds', async () => {
    const { authenticateAgent } = createUseCases();

    const authenticate = authenticateAgent.execute(AgentToken.generate().toPrimitives());

    await expect(authenticate).rejects.toMatchObject({ code: 'token_invalid' });
  });

  it('refuses a value that is not shaped like an agent token, without a lookup', async () => {
    const transaction = new ImmediateTransaction();
    const run = spyOn(transaction, 'run');
    const authenticateAgent = new AuthenticateAgentUseCase(
      new InMemoryAgentRepository(),
      transaction,
    );

    const authenticate = authenticateAgent.execute('rpo_operator-token');

    await expect(authenticate).rejects.toMatchObject({ code: 'token_invalid' });
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses the token of a removed agent', async () => {
    const token = AgentToken.generate();
    const removed = Agent.fromPrimitives(AgentName.create('builder-1'), {
      tokenHash: await token.hash(),
      status: 'removed',
    });
    const { authenticateAgent } = createUseCases(new InMemoryAgentRepository([removed]));

    const authenticate = authenticateAgent.execute(token.toPrimitives());

    await expect(authenticate).rejects.toMatchObject({ code: 'token_invalid' });
  });
});
