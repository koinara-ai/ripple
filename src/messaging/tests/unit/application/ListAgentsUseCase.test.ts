import { describe, expect, it } from 'bun:test';
import { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';

const now = new Date('2026-12-11T09:42:00.000Z');

const createListAgents = (agents: Agent[], newsSignal = new QuietNewsSignal()) =>
  new ListAgentsUseCase(
    new InMemoryAgentRepository(agents),
    newsSignal,
    new ImmediateTransaction(),
    new FixedClock(now),
  );

describe('Listing agents', () => {
  it('shows when a seen agent was last seen, and none for one never seen', async () => {
    const seen = Agent.register(AgentName.create('builder-1'), 'hash-b');
    seen.markSeenAt(new Date('2026-12-11T09:30:12.345Z'));
    const listAgents = createListAgents([
      seen,
      Agent.register(AgentName.create('builder-2'), 'hash-c'),
    ]);

    const { agents } = await listAgents.execute();

    expect(agents).toEqual([
      {
        name: 'builder-1',
        status: 'active',
        last_seen_at: '2026-12-11T09:30:12.345Z',
        waiting: false,
      },
      { name: 'builder-2', status: 'active', waiting: false },
    ]);
  });

  it('shows an agent with an open wait as waiting', async () => {
    const listAgents = createListAgents(
      [
        Agent.register(AgentName.create('builder-1'), 'hash-b'),
        Agent.register(AgentName.create('coordinator'), 'hash-c'),
      ],
      new QuietNewsSignal(['coordinator']),
    );

    const { agents } = await listAgents.execute();

    expect(agents.map(({ name, waiting }) => ({ name, waiting }))).toEqual([
      { name: 'builder-1', waiting: false },
      { name: 'coordinator', waiting: true },
    ]);
  });

  it('lists every agent by name with its status, never its token hash, as of now', async () => {
    const listAgents = createListAgents([
      Agent.register(AgentName.create('coordinator'), 'hash-c'),
      Agent.register(AgentName.create('builder-1'), 'hash-b'),
    ]);

    const listed = await listAgents.execute();

    expect(listed).toEqual({
      now: '2026-12-11T09:42:00.000Z',
      agents: [
        { name: 'builder-1', status: 'active', waiting: false },
        { name: 'coordinator', status: 'active', waiting: false },
      ],
    });
  });
});
