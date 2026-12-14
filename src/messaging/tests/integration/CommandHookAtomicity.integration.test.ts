import { Database } from 'bun:sqlite';
import { describe, expect, it, mock } from 'bun:test';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { FakeFailingMessageRepository } from '@/messaging/tests/fakes/FakeFailingMessageRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { QuietAuditEvents } from '@/messaging/tests/fakes/QuietAuditEvents';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

const answered = (text: string) =>
  HookReport.ended({ ending: { status: 0 }, stdout: new TextEncoder().encode(text), stderr: '' });

// The use cases over a real store and its transaction, whose message saves fail on demand after
// the command hooks ran, so the second run's rollback shows.
const createStore = async (tables: HookTable[], answer: (run: CommandHookRun) => HookReport) => {
  const database = new Database(':memory:', { strict: true });
  database.run('pragma foreign_keys = on');
  for (const migration of migrations) {
    database.run(migration);
  }
  const agentRepository = new SqliteAgentRepository(database);
  for (const name of ['lead', 'builder', 'reviewer']) {
    await agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
  }
  const sqliteMessages = new SqliteMessageRepository(database);
  const messageRepository = new FakeFailingMessageRepository(sqliteMessages);
  const useCases = MessagingFactory.createUseCases({
    agentRepository,
    contactRepository: new SqliteContactRepository(database),
    messageRepository,
    refusalRepository: new SqliteRefusalRepository(database),
    hookSet: hookSetOf([{ name: 'loop-guard', off: true }, ...tables]),
    commandHooks: { run: mock(async (run: CommandHookRun) => answer(run)) },
    auditEvents: new QuietAuditEvents(),
    transaction: new SqliteTransaction(database),
    clock: new FixedClock(new Date('2026-12-13T10:10:00.000Z')),
    newsSignal: new QuietNewsSignal(),
    notifier: { notify: mock(), forget: mock() },
    newsRequests: new UnservedNewsRequests(),
  });
  const count = () =>
    database.query<{ count: number }, []>('select count(*) as count from messages').get()?.count;
  const stored = async (id: string) =>
    (await sqliteMessages.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();
  return { messageRepository, count, stored, ...useCases };
};

const send = (to: string[]) => ({
  sender: 'lead',
  token: tokenOf('lead'),
  to,
  kind: 'note',
  body: 'Ready for review.',
  idempotencyKey: 'k-1',
});

describe('The second run of a send or a release', () => {
  it('stores no message of a two-recipient send whose second save fails after its hooks ran', async () => {
    const store = await createStore([{ name: 'scan', on: 'send', run: ['/bin/scan'] }], () =>
      answered(''),
    );
    store.messageRepository.failSave(2, new Error('The disk is full.'));

    const sent = store.sendMessage.execute(send(['builder', 'reviewer']));

    await expect(sent).rejects.toThrow('The disk is full.');
    expect(store.count()).toBe(0);
  });

  it('leaves the key holder unmarked when saving the released message fails after the mark', async () => {
    const store = await createStore(
      [
        { name: 'review', on: 'deliver', to: 'reviewer', decide: 'hold', reason: 'Look.' },
        { name: 'scan', on: 'deliver', to: 'reviewer', run: ['/bin/scan'] },
      ],
      () => answered('{"decision":"allow","body":"[data] Ready."}'),
    );
    const [first, ...later] = await store.sendMessage.execute(send(['builder', 'reviewer']));
    const held = later[0] ?? first;
    store.messageRepository.failSave(2, new Error('The disk is full.'));

    const released = store.releaseHeldMessage.execute(held.id);

    await expect(released).rejects.toThrow('The disk is full.');
    expect(await store.stored(first.id)).not.toHaveProperty('rewritten');
    expect(await store.stored(held.id)).toMatchObject({
      body: 'Ready for review.',
      hold: { state: 'held' },
    });
  });
});
