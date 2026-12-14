import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { FakeFailingContactRepository } from '@/messaging/tests/fakes/FakeFailingContactRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { QuietAuditEvents } from '@/messaging/tests/fakes/QuietAuditEvents';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';
import { UnstartableCommandHooks } from '@/messaging/tests/fakes/UnstartableCommandHooks';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

// A set that fails after its first write, over the real store and transaction: the rollback, not
// the order of the checks, is what leaves the old pairs and scoped state intact (ADR 0042).
let database: Database;

const createUseCases = async () => {
  database = new Database(':memory:', { strict: true });
  database.run('pragma foreign_keys = on');
  for (const migration of migrations) {
    database.run(migration);
  }
  const agentRepository = new SqliteAgentRepository(database);
  for (const name of ['coordinator', 'lead-7', 'impl-7']) {
    await agentRepository.save(Agent.register(AgentName.create(name), `hash-${name}`));
  }
  const contactRepository = new FakeFailingContactRepository(new SqliteContactRepository(database));
  const useCases = MessagingFactory.createUseCases({
    agentRepository,
    contactRepository,
    refusalRepository: new SqliteRefusalRepository(database),
    hookSet: hookSetOf([]),
    commandHooks: new UnstartableCommandHooks(),
    auditEvents: new QuietAuditEvents(),
    messageRepository: new SqliteMessageRepository(database),
    transaction: new SqliteTransaction(database),
    clock: new FixedClock(new Date('2026-12-11T09:30:00.000Z')),
    newsSignal: new QuietNewsSignal(),
    notifier: { notify: mock(), forget: mock() },
    newsRequests: new UnservedNewsRequests(),
  });
  return { contactRepository, ...useCases };
};

describe('Setting contacts over the store', () => {
  afterEach(() => {
    database.close();
  });

  it('keeps the old pairs and scoped state of every agent when the set fails after its first write', async () => {
    const { contactRepository, setContacts, showContacts } = await createUseCases();
    await setContacts.execute('lead-7', ['coordinator']);
    contactRepository.failNext('replace', new Error('disk full'));

    const set = setContacts.execute('lead-7', ['impl-7']);

    await expect(set).rejects.toThrow('disk full');
    expect(
      await Promise.all(
        ['lead-7', 'coordinator', 'impl-7'].map((name) => showContacts.execute(name)),
      ),
    ).toEqual([
      { name: 'lead-7', scoped: true, contacts: ['coordinator'] },
      { name: 'coordinator', scoped: true, contacts: ['lead-7'] },
      { name: 'impl-7', scoped: false, contacts: [] },
    ]);
  });

  it('keeps the old pairs and scoped state of every agent when scoping fails after the pairs are written', async () => {
    const { contactRepository, setContacts, showContacts } = await createUseCases();
    await setContacts.execute('lead-7', ['coordinator']);
    contactRepository.failNext('scope', new Error('disk full'));

    const set = setContacts.execute('lead-7', ['impl-7']);

    await expect(set).rejects.toThrow('disk full');
    expect(
      await Promise.all(
        ['lead-7', 'coordinator', 'impl-7'].map((name) => showContacts.execute(name)),
      ),
    ).toEqual([
      { name: 'lead-7', scoped: true, contacts: ['coordinator'] },
      { name: 'coordinator', scoped: true, contacts: ['lead-7'] },
      { name: 'impl-7', scoped: false, contacts: [] },
    ]);
  });

  it('keeps the agent scoped with its old pairs when clearing it fails', async () => {
    const { contactRepository, setContacts, showContacts } = await createUseCases();
    await setContacts.execute('lead-7', ['coordinator']);
    contactRepository.failNext('unscope', new Error('disk full'));

    const cleared = setContacts.execute('lead-7', []);

    await expect(cleared).rejects.toThrow('disk full');
    expect(
      await Promise.all(['lead-7', 'coordinator'].map((name) => showContacts.execute(name))),
    ).toEqual([
      { name: 'lead-7', scoped: true, contacts: ['coordinator'] },
      { name: 'coordinator', scoped: true, contacts: ['lead-7'] },
    ]);
  });
});
