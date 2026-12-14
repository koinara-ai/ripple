import { Database } from 'bun:sqlite';
import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { FakeFailingMessageRepository } from '@/messaging/tests/fakes/FakeFailingMessageRepository';
import { FakeFailingRefusalRepository } from '@/messaging/tests/fakes/FakeFailingRefusalRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { QuietAuditEvents } from '@/messaging/tests/fakes/QuietAuditEvents';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';
import { UnstartableCommandHooks } from '@/messaging/tests/fakes/UnstartableCommandHooks';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

const now = new Date('2026-12-13T10:10:00.000Z');

// A send over the real store and its transaction, whose message and refusal stores fail on
// demand, so a failure halfway shows what the rollback undoes.
const createStore = async (tables: HookTable[]) => {
  const database = new Database(':memory:', { strict: true });
  database.run('pragma foreign_keys = on');
  for (const migration of migrations) {
    database.run(migration);
  }
  const agentRepository = new SqliteAgentRepository(database);
  for (const name of ['lead', 'builder', 'x-1', 'x-2']) {
    await agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
  }
  const messageRepository = new FakeFailingMessageRepository(new SqliteMessageRepository(database));
  const refusalRepository = new FakeFailingRefusalRepository(new SqliteRefusalRepository(database));
  const useCases = MessagingFactory.createUseCases({
    agentRepository,
    contactRepository: new SqliteContactRepository(database),
    messageRepository,
    refusalRepository,
    hookSet: hookSetOf(tables),
    commandHooks: new UnstartableCommandHooks(),
    auditEvents: new QuietAuditEvents(),
    transaction: new SqliteTransaction(database),
    clock: new FixedClock(now),
    newsSignal: new QuietNewsSignal(),
    notifier: { notify: mock(), forget: mock() },
    newsRequests: new UnservedNewsRequests(),
  });
  const rows = (table: string) => database.query(`select count(*) as count from ${table}`).get();
  const refusals = () =>
    database.query('select sender, recipient, hook from refusals order by sender, recipient').all();
  const agentStatus = (name: string) =>
    database.query('select status from agents where name = $name').get({ name });
  const held = (id: string) =>
    database
      .query<{ hold_state: string }, { id: string }>(
        'select hold_state from messages where id = $id',
      )
      .get({ id });
  const answerOf = (id: string) =>
    database
      .query<{ question_state: string; answer: string | null }, { id: string }>(
        'select question_state, answer from messages where id = $id',
      )
      .get({ id });
  return {
    messageRepository,
    refusalRepository,
    ...useCases,
    rows,
    refusals,
    held,
    answerOf,
    agentStatus,
  };
};

const send = (to: string[]) => ({
  sender: 'lead',
  token: tokenOf('lead'),
  to,
  kind: 'note',
  body: 'Ready for review.',
});

describe('A send with hooks, on the store', () => {
  it('stores no refusal record when a later one fails to save, and fails', async () => {
    const { refusalRepository, sendMessage, rows } = await createStore([
      { name: 'outside', on: 'send', to: 'x-*', decide: 'refuse', reason: 'No.' },
    ]);
    refusalRepository.failSave(2, new Error('disk full'));

    const sent = sendMessage.execute(send(['x-1', 'x-2']));

    await expect(sent).rejects.toThrow('disk full');
    expect(rows('refusals')).toEqual({ count: 0 });
    expect(rows('messages')).toEqual({ count: 0 });
  });

  it('stores no message and no record when the second message of a send fails to save', async () => {
    const { messageRepository, sendMessage, rows } = await createStore([]);
    messageRepository.failSave(2, new Error('disk full'));

    const sent = sendMessage.execute(send(['builder', 'x-1']));

    await expect(sent).rejects.toThrow('disk full');
    expect(rows('messages')).toEqual({ count: 0 });
    expect(rows('refusals')).toEqual({ count: 0 });
  });

  it.each(['releaseHeldMessage', 'rejectHeldMessage'] as const)(
    'keeps an answer held, and its question as it was, when the second save of %s fails',
    async (decision) => {
      const store = await createStore([
        { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
      ]);
      const [question] = await store.sendMessage.execute({
        ...send(['builder']),
        kind: 'question',
      });
      const answer = await store.replyToMessage.execute({
        replier: 'builder',
        token: tokenOf('builder'),
        message: question.id,
        kind: 'answer',
        body: 'The fast one.',
      });
      store.messageRepository.failSave(2, new Error('disk full'));

      const decided = store[decision].execute(answer.id);

      await expect(decided).rejects.toThrow('disk full');
      expect(store.held(answer.id)).toEqual({ hold_state: 'held' });
      expect(store.answerOf(question.id)).toEqual({ question_state: 'pending', answer: answer.id });
    },
  );

  it('commits the refusal records of a send refused by one chain and by two, and of a refused reply', async () => {
    const store = await createStore([
      { name: 'outside', on: 'send', to: 'x-*', decide: 'refuse', reason: 'No.' },
      { name: 'no-results', on: 'send', kind: 'result', decide: 'refuse', reason: 'No.' },
    ]);
    const [question] = await store.sendMessage.execute({ ...send(['builder']), kind: 'question' });

    const refusedOnce = store.sendMessage.execute(send(['builder', 'x-1']));
    await expect(refusedOnce).rejects.toMatchObject({ code: 'message_refused' });
    const refusedTwice = store.sendMessage.execute(send(['x-1', 'x-2']));
    await expect(refusedTwice).rejects.toMatchObject({ code: 'message_refused' });
    const refusedReply = store.replyToMessage.execute({
      replier: 'builder',
      token: tokenOf('builder'),
      message: question.id,
      kind: 'result',
      body: 'Done.',
    });
    await expect(refusedReply).rejects.toMatchObject({ code: 'message_refused' });

    expect(store.refusals()).toEqual([
      { sender: 'builder', recipient: 'lead', hook: 'no-results' },
      { sender: 'lead', recipient: 'x-1', hook: 'outside' },
      { sender: 'lead', recipient: 'x-1', hook: 'outside' },
      { sender: 'lead', recipient: 'x-2', hook: 'outside' },
    ]);
    expect(store.rows('messages')).toEqual({ count: 1 });
  });

  it('stores no refusal record when the first one fails to save', async () => {
    const store = await createStore([
      { name: 'outside', on: 'send', to: 'x-*', decide: 'refuse', reason: 'No.' },
    ]);
    store.refusalRepository.failSave(1, new Error('disk full'));

    const sent = store.sendMessage.execute(send(['x-1', 'x-2']));

    await expect(sent).rejects.toThrow('disk full');
    expect(store.rows('refusals')).toEqual({ count: 0 });
  });

  it.each(['releaseHeldMessage', 'rejectHeldMessage'] as const)(
    'keeps a held note held when its save during %s fails',
    async (decision) => {
      const store = await createStore([
        { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Wait.' },
      ]);
      const [held] = await store.sendMessage.execute(send(['builder']));
      store.messageRepository.failSave(1, new Error('disk full'));

      const decided = store[decision].execute(held.id);

      await expect(decided).rejects.toThrow('disk full');
      expect(store.held(held.id)).toEqual({ hold_state: 'held' });
    },
  );

  it('removes nothing and rejects nothing when a later save of a removal fails', async () => {
    const store = await createStore([
      { name: 'wait', on: 'deliver', to: 'builder', decide: 'hold', reason: 'Wait.' },
    ]);
    const [first] = await store.sendMessage.execute(send(['builder']));
    const [second] = await store.sendMessage.execute(send(['builder']));
    store.messageRepository.failSave(2, new Error('disk full'));

    const removed = store.removeAgent.execute('builder');

    await expect(removed).rejects.toThrow('disk full');
    expect([store.held(first.id), store.held(second.id)]).toEqual([
      { hold_state: 'held' },
      { hold_state: 'held' },
    ]);
    expect(store.agentStatus('builder')).toEqual({ status: 'active' });
  });
});
