import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { AuthenticateAgentUseCase } from '@/messaging/application/AuthenticateAgentUseCase';
import { NewsService } from '@/messaging/application/NewsService';
import { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';

const createUseCases = (agentRepository = new InMemoryAgentRepository()) => {
  const transaction = new ImmediateTransaction();
  const newsSignal = new QuietNewsSignal();
  return {
    agentRepository,
    transaction,
    newsSignal,
    addAgent: new AddAgentUseCase(agentRepository, transaction),
    authenticateAgent: new AuthenticateAgentUseCase(agentRepository, transaction),
    rotateAgentToken: new RotateAgentTokenUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      transaction,
      new NewsService(
        new InMemoryMessageRepository(),
        newsSignal,
        { notify: mock() },
        new FixedClock(new Date('2026-12-11T09:30:12.345Z')),
      ),
    ),
  };
};

describe('Rotating an agent token', () => {
  it('gives the agent a new token that authenticates it, and the old one stops at once', async () => {
    const { addAgent, authenticateAgent, rotateAgentToken } = createUseCases();
    const oldToken = await addAgent.execute('builder-1');

    const newToken = await rotateAgentToken.execute('builder-1');

    expect(newToken).not.toBe(oldToken);
    expect(await authenticateAgent.execute(newToken)).toBe('builder-1');
    await expect(authenticateAgent.execute(oldToken)).rejects.toMatchObject({
      code: 'token_invalid',
    });
  });

  it('refuses a name that no agent has, well formed or not, and registers nothing', async () => {
    const { agentRepository, rotateAgentToken } = createUseCases();

    const refusals = await Promise.all(
      ['nobody', 'Not-A-Name'].map((name) =>
        rotateAgentToken.execute(name).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([{ code: 'agent_unknown' }, { code: 'agent_unknown' }]);
    expect(await agentRepository.findAll()).toEqual([]);
  });

  it('refuses a removed agent and keeps it removed without a token', async () => {
    const removed = Agent.fromPrimitives(AgentName.create('builder-1'), { status: 'removed' });
    const { agentRepository, rotateAgentToken } = createUseCases(
      new InMemoryAgentRepository([removed]),
    );

    const rotate = rotateAgentToken.execute('builder-1');

    await expect(rotate).rejects.toMatchObject({ code: 'agent_removed' });
    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it("raises the agent's signal once committed, so its live waits check the new token", async () => {
    const { transaction, newsSignal, addAgent, rotateAgentToken } = createUseCases();
    await addAgent.execute('builder-1');
    const events: string[] = [];
    spyOn(transaction, 'run').mockImplementation(async (work) => {
      const result = await work();
      events.push('commit');
      return result;
    });
    spyOn(newsSignal, 'raise').mockImplementation((agents) => {
      events.push(`raise ${agents.map((agent) => agent.value).join(', ')}`);
    });

    await rotateAgentToken.execute('builder-1');

    expect(events).toEqual(['commit', 'raise builder-1']);
  });

  it('raises nothing when it refuses the rotation', async () => {
    const { newsSignal, rotateAgentToken } = createUseCases();
    const raise = spyOn(newsSignal, 'raise');

    await rotateAgentToken.execute('builder-1').catch(() => 'refused');

    expect(raise).not.toHaveBeenCalled();
  });
});
