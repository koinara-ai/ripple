import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';

const now = new Date('2026-12-11T09:42:00.000Z');

const name = (text: string) => AgentName.create(text);

// The coordinator was last seen and is waiting, and retired was removed; the contacts are arranged
// by each test through the operator's use case.
const createUseCases = (
  transaction = new FakeInterleavedTransaction(new ImmediateTransaction()),
) => {
  const coordinator = Agent.register(name('coordinator'), 'hash-c');
  coordinator.markSeenAt(new Date('2026-12-11T09:30:12.345Z'));
  const retired = Agent.register(name('retired'), 'hash-r');
  retired.remove();
  return inMemoryUseCases({
    agentRepository: new InMemoryAgentRepository([
      coordinator,
      retired,
      ...['lead-7', 'impl-7', 'lead-8', 'free-1', 'free-2'].map((agent) =>
        Agent.register(name(agent), `hash-${agent}`),
      ),
    ]),
    newsSignal: new QuietNewsSignal(['coordinator']),
    clock: new FixedClock(now),
    transaction,
  });
};

const namesListed = async (
  { listReachableAgents }: ReturnType<typeof createUseCases>,
  caller: string,
) => (await listReachableAgents.execute(caller)).agents.map((agent) => agent.name);

describe('Listing the agents an agent can reach', () => {
  it('shows a scoped agent itself and its contacts in name order, with presence', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('lead-7', ['impl-7', 'coordinator']);

    const listed = await useCases.listReachableAgents.execute('lead-7');

    expect(listed).toEqual({
      now: now.toISOString(),
      agents: [
        {
          name: 'coordinator',
          status: 'active',
          last_seen_at: '2026-12-11T09:30:12.345Z',
          waiting: true,
        },
        { name: 'impl-7', status: 'active', waiting: false },
        { name: 'lead-7', status: 'active', waiting: false },
      ],
    });
  });

  it('shows a removed contact, with status removed', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('lead-7', ['retired']);

    const { agents } = await useCases.listReachableAgents.execute('lead-7');

    expect(agents).toEqual([
      { name: 'lead-7', status: 'active', waiting: false },
      { name: 'retired', status: 'removed', waiting: false },
    ]);
  });

  it('shows a scoped agent whose last contact was dropped only itself', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('coordinator', ['lead-7', 'lead-8']);
    await useCases.setContacts.execute('coordinator', ['lead-7']);

    const listed = await namesListed(useCases, 'lead-8');

    expect(listed).toEqual(['lead-8']);
  });

  it('shows an agent that is not scoped itself and every agent that is not scoped', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('lead-7', ['impl-7', 'coordinator']);

    const listed = await namesListed(useCases, 'free-1');

    expect(listed).toEqual(['free-1', 'free-2', 'lead-8', 'retired']);
  });

  it('shows every agent when no agent is scoped, as the operator sees them', async () => {
    const { listReachableAgents, listAgents } = createUseCases();

    const [reachable, every] = await Promise.all([
      listReachableAgents.execute('free-1'),
      listAgents.execute(),
    ]);

    expect(reachable).toEqual(every);
    expect(every.agents).toHaveLength(7);
  });

  it('keeps showing the operator every agent once agents are scoped', async () => {
    const useCases = createUseCases();
    await useCases.setContacts.execute('lead-7', ['impl-7', 'coordinator']);

    const { agents } = await useCases.listAgents.execute();

    expect(agents.map((agent) => agent.name)).toEqual([
      'coordinator',
      'free-1',
      'free-2',
      'impl-7',
      'lead-7',
      'lead-8',
      'retired',
    ]);
  });

  it('lists the reach as a contact change that commits before its transaction leaves it', async () => {
    const transaction = new FakeInterleavedTransaction(new ImmediateTransaction());
    const useCases = createUseCases(transaction);
    transaction.interleave(1, () => useCases.setContacts.execute('free-1', ['free-2']));

    const listed = await namesListed(useCases, 'free-1');

    expect(listed).toEqual(['free-1', 'free-2']);
  });
});
