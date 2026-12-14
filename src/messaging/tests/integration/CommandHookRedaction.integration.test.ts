import { Database } from 'bun:sqlite';
import { describe, expect, it, mock } from 'bun:test';
import type { GateHookRun } from '@/messaging/application/ports/CommandHooks';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { QuietAuditEvents } from '@/messaging/tests/fakes/QuietAuditEvents';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

// Built at run time, so no scanner sees a whole secret-looking value in the source.
const canary = ['pin', 'canary', '7311'].join('-');

const redacting = (command: GateHookRun) => {
  const body = command.message.body.value.replaceAll(canary, '[redacted]');
  return HookReport.ended({
    ending: { status: 0 },
    stdout: new TextEncoder().encode(JSON.stringify({ decision: 'allow', body })),
    stderr: '',
  });
};

describe('A send hook that redacts', () => {
  it('keeps the redacted content and its digest out of every column of every table', async () => {
    const database = new Database(':memory:', { strict: true });
    database.run('pragma foreign_keys = on');
    for (const migration of migrations) {
      database.run(migration);
    }
    const agentRepository = new SqliteAgentRepository(database);
    for (const name of ['lead', 'builder']) {
      await agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
    }
    const commandHooks = { run: mock(async (command: GateHookRun) => redacting(command)) };
    const { sendMessage } = MessagingFactory.createUseCases({
      agentRepository,
      contactRepository: new SqliteContactRepository(database),
      messageRepository: new SqliteMessageRepository(database),
      refusalRepository: new SqliteRefusalRepository(database),
      hookSet: hookSetOf([
        { name: 'redact', on: 'send', run: ['/bin/redact'] },
        { name: 'inspect', on: 'deliver', run: ['/bin/inspect'] },
      ]),
      commandHooks,
      auditEvents: new QuietAuditEvents(),
      transaction: new SqliteTransaction(database),
      clock: new FixedClock(new Date('2026-12-13T10:10:00.000Z')),
      newsSignal: new QuietNewsSignal(),
      notifier: { notify: mock(), forget: mock() },
      newsRequests: new UnservedNewsRequests(),
    });
    const submitted = `Call me with the PIN ${canary}.`;
    const digest = new Bun.CryptoHasher('sha256').update(submitted).digest('hex');

    await sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['builder'],
      kind: 'note',
      body: submitted,
      idempotencyKey: 'pin-1',
    });

    const toDeliver = commandHooks.run.mock.calls
      .map(([run]) => run)
      .find(({ hook }) => hook.point === 'deliver');
    expect(toDeliver?.message.body.value).toBe('Call me with the PIN [redacted].');
    const tables = database
      .query<{ name: string }, []>("select name from sqlite_master where type = 'table'")
      .all()
      .map(({ name }) => name);
    const everything = tables
      .map((table) => JSON.stringify(database.query(`select * from "${table}"`).all()))
      .join('\n');
    expect(tables).toContain('messages');
    expect(everything).toContain('Call me with the PIN [redacted].');
    expect(everything).not.toContain(canary);
    expect(everything).not.toContain(digest);
  });
});
