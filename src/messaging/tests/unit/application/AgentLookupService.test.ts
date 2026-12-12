import { describe, expect, it } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenRefusal } from '@/messaging/tests/unit/testTokens';

const createService = async () => {
  const agentRepository = new InMemoryAgentRepository();
  const transaction = new ImmediateTransaction();
  const agentLookup = new AgentLookupService(agentRepository);
  const { addAgent, rotateAgentToken } = inMemoryUseCases({ agentRepository, transaction });
  const token = await addAgent.execute('builder-1');
  const rotate = () => rotateAgentToken.execute('builder-1');
  const remove = async () => {
    const agent = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    agent.remove();
    await agentRepository.save(agent);
  };
  const checkCaller = async (name: string, callerToken: string) =>
    agentLookup.checkCaller(AgentName.create(name), await AgentToken.create(callerToken).hash());
  return { token, rotate, remove, checkCaller };
};

describe('Checking that a caller still holds its token', () => {
  it('passes the agent whose current token the call came with', async () => {
    const { token, checkCaller } = await createService();

    await expect(checkCaller('builder-1', token)).resolves.toBeUndefined();
  });

  it('refuses a token that was rotated', async () => {
    const { token, rotate, checkCaller } = await createService();
    await rotate();

    await expect(checkCaller('builder-1', token)).rejects.toMatchObject(tokenRefusal);
  });

  it('refuses the token of a removed agent', async () => {
    const { token, remove, checkCaller } = await createService();
    await remove();

    await expect(checkCaller('builder-1', token)).rejects.toMatchObject(tokenRefusal);
  });

  it('refuses a name that no agent has', async () => {
    const { token, checkCaller } = await createService();

    await expect(checkCaller('nobody', token)).rejects.toMatchObject(tokenRefusal);
  });
});
