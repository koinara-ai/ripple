import { describe, expect, it, mock } from 'bun:test';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenRefusal } from '@/messaging/tests/unit/testTokens';

const createService = async () => {
  const agentRepository = new InMemoryAgentRepository();
  const transaction = new ImmediateTransaction();
  const agentLookup = new AgentLookupService(agentRepository);
  const token = await new AddAgentUseCase(agentRepository, transaction).execute('builder-1');
  const rotate = () =>
    new RotateAgentTokenUseCase(
      agentLookup,
      agentRepository,
      transaction,
      new NewsService(
        new InMemoryMessageRepository(),
        new QuietNewsSignal(),
        { notify: mock() },
        new FixedClock(new Date('2026-12-11T09:30:12.345Z')),
      ),
    ).execute('builder-1');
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
