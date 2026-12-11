import { describe, expect, it, spyOn } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MarkAgentSeenUseCase } from '@/messaging/application/MarkAgentSeenUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';

const markSeenAt = (
  agentRepository: InMemoryAgentRepository,
  time: string,
  transaction = new ImmediateTransaction(),
) =>
  new MarkAgentSeenUseCase(
    new AgentLookupService(agentRepository),
    agentRepository,
    transaction,
    new FixedClock(new Date(`2026-12-11T${time}Z`)),
  );

const lastSeenOf = async (agentRepository: InMemoryAgentRepository) => {
  const agent = await agentRepository.findByName(AgentName.create('builder-1'));
  return agent.getOrThrow().toPrimitives().lastSeenAt;
};

const seenAt = (time: string) => {
  const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');
  agent.markSeenAt(new Date(`2026-12-11T${time}Z`));
  return new InMemoryAgentRepository([agent]);
};

describe('Marking an agent seen', () => {
  it('stores when an agent never seen was seen', async () => {
    const agentRepository = new InMemoryAgentRepository([
      Agent.register(AgentName.create('builder-1'), 'hash-1'),
    ]);

    await markSeenAt(agentRepository, '09:30:12.345').execute('builder-1');

    expect(await lastSeenOf(agentRepository)).toBe('2026-12-11T09:30:12.345Z');
  });

  it('keeps the stored time within a minute of it', async () => {
    const agentRepository = seenAt('09:30:00.000');

    await markSeenAt(agentRepository, '09:30:59.999').execute('builder-1');

    expect(await lastSeenOf(agentRepository)).toBe('2026-12-11T09:30:00.000Z');
  });

  it('stores a later time a minute after the stored one', async () => {
    const agentRepository = seenAt('09:30:00.000');

    await markSeenAt(agentRepository, '09:31:00.000').execute('builder-1');

    expect(await lastSeenOf(agentRepository)).toBe('2026-12-11T09:31:00.000Z');
  });

  it('leaves a time another request just stored, instead of writing over it', async () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');
    const agentRepository = new InMemoryAgentRepository([agent]);
    const transaction = new ImmediateTransaction();
    const markSeen = markSeenAt(agentRepository, '09:30:30.000', transaction);
    // Another request marks the agent seen and commits just before this transaction starts.
    const run = spyOn(transaction, 'run').mockImplementation(async (work) => {
      const seenByAnother = Agent.register(AgentName.create('builder-1'), 'hash-1');
      seenByAnother.markSeenAt(new Date('2026-12-11T09:30:00.000Z'));
      await agentRepository.save(seenByAnother);
      return work();
    });

    await markSeen.execute('builder-1');

    expect(run).toHaveBeenCalledTimes(1);
    expect(await lastSeenOf(agentRepository)).toBe('2026-12-11T09:30:00.000Z');
  });

  it('stores the time it was seen in the same transaction that found it outdated', async () => {
    const agentRepository = new InMemoryAgentRepository([
      Agent.register(AgentName.create('builder-1'), 'hash-1'),
    ]);
    const transaction = new ImmediateTransaction();
    const markSeen = markSeenAt(agentRepository, '09:30:30.000', transaction);
    let storedWhenTheTransactionEnds: string | undefined;
    const run = spyOn(transaction, 'run').mockImplementation(async (work) => {
      const result = await work();
      storedWhenTheTransactionEnds = await lastSeenOf(agentRepository);
      return result;
    });

    await markSeen.execute('builder-1');

    expect(run).toHaveBeenCalledTimes(1);
    expect(storedWhenTheTransactionEnds).toBe('2026-12-11T09:30:30.000Z');
  });
});
