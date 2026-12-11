import { Database } from 'bun:sqlite';
import { describe, expect, it } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MarkAgentSeenUseCase } from '@/messaging/application/MarkAgentSeenUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

// ADR 0023 keeps presence to within a minute so that an agent that calls often costs the store one
// write a minute. The store's own count of changed rows shows the writes, with no double.
const createStore = async () => {
  const database = new Database(':memory:', { strict: true });
  for (const migration of migrations) {
    database.run(migration);
  }
  const agentRepository = new SqliteAgentRepository(database);
  await agentRepository.save(Agent.register(AgentName.create('builder-1'), 'hash-1'));
  const markSeenAt = (time: string) =>
    new MarkAgentSeenUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      new SqliteTransaction(database),
      new FixedClock(new Date(`2026-12-11T${time}Z`)),
    ).execute('builder-1');
  const changedRows = () =>
    database.query<{ count: number }, []>('select total_changes() as count').get()?.count ?? 0;
  return { markSeenAt, changedRows };
};

describe('Marking an agent seen in the store', () => {
  it('writes the store once for all the requests within a minute', async () => {
    const { markSeenAt, changedRows } = await createStore();
    const before = changedRows();

    for (const time of ['09:30:00.000', '09:30:20.000', '09:30:40.000', '09:30:59.999']) {
      await markSeenAt(time);
    }

    expect(changedRows() - before).toBe(1);
  });
});
