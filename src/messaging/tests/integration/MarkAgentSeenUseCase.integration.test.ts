import { Database } from 'bun:sqlite';
import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { QuietAuditEvents } from '@/messaging/tests/fakes/QuietAuditEvents';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';
import { UnstartableCommandHooks } from '@/messaging/tests/fakes/UnstartableCommandHooks';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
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
    MessagingFactory.createUseCases({
      agentRepository,
      contactRepository: new SqliteContactRepository(database),
      refusalRepository: new SqliteRefusalRepository(database),
      hookSet: hookSetOf([]),
      commandHooks: new UnstartableCommandHooks(),
      auditEvents: new QuietAuditEvents(),
      messageRepository: new SqliteMessageRepository(database),
      transaction: new SqliteTransaction(database),
      clock: new FixedClock(new Date(`2026-12-11T${time}Z`)),
      newsSignal: new QuietNewsSignal(),
      notifier: { notify: mock(), forget: mock() },
      newsRequests: new UnservedNewsRequests(),
    }).markAgentSeen.execute('builder-1');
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
