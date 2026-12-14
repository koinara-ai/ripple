import { Database } from 'bun:sqlite';
import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { Reason } from '@/messaging/domain/value-objects/Reason';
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
import { UnstartableCommandHooks } from '@/messaging/tests/fakes/UnstartableCommandHooks';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { Maybe } from '@/shared/domain/Maybe';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

const now = new Date('2026-12-12T09:30:00.000Z');
const builder = AgentName.create('builder-1');

// A wait that acknowledges, over the real store and its transaction. The store is wrapped in a
// fake whose n-th save fails, so a take that fails halfway shows what the rollback undoes.
const createStore = async () => {
  const database = new Database(':memory:', { strict: true });
  for (const migration of migrations) {
    database.run(migration);
  }
  const agentRepository = new SqliteAgentRepository(database);
  const messageRepository = new FakeFailingMessageRepository(new SqliteMessageRepository(database));
  const clock = new FixedClock(now);
  for (const name of ['coordinator', 'builder-1']) {
    await agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
  }
  const send = async (body: string) =>
    messageRepository.save(
      Message.send({
        sender: AgentName.create('coordinator'),
        recipient: builder,
        kind: Kind.create('note'),
        ...delivered(Body.create(body)),
        sentAt: now,
        idempotencyKey: Maybe.none(),
      }),
    );
  const { waitForNews } = MessagingFactory.createUseCases({
    agentRepository,
    contactRepository: new SqliteContactRepository(database),
    refusalRepository: new SqliteRefusalRepository(database),
    hookSet: hookSetOf([]),
    commandHooks: new UnstartableCommandHooks(),
    auditEvents: new QuietAuditEvents(),
    messageRepository,
    transaction: new SqliteTransaction(database),
    clock,
    newsSignal: new QuietNewsSignal(),
    notifier: { notify: mock(), forget: mock() },
    newsRequests: new UnservedNewsRequests(),
  });
  const wait = () =>
    waitForNews.execute(
      { waiter: 'builder-1', token: tokenOf('builder-1'), timeoutSeconds: 0, acknowledge: true },
      new AbortController().signal,
    );
  return { messageRepository, send, wait };
};

// A note builder-1 sent that loop-guard holds.
const heldFromBuilder = (body: string) =>
  Message.send({
    sender: builder,
    recipient: AgentName.create('coordinator'),
    kind: Kind.create('note'),
    ...delivered(Body.create(body)),
    initialState: {
      state: 'held',
      hook: HookName.fromPrimitives('loop-guard'),
      reason: Reason.parse('Loop.').getOrThrow(),
      tellSender: true,
      hooksRun: [HookName.fromPrimitives('loop-guard')],
    },
    sentAt: now,
    idempotencyKey: Maybe.none(),
  });

describe('A wait that acknowledges, on the store', () => {
  it('commits the notes it returns as acknowledged, so the inbox no longer lists them', async () => {
    const { messageRepository, send, wait } = await createStore();
    await send('Build the parser.');

    const news = await wait();

    expect(news.messages.map((message) => message.state)).toEqual(['acknowledged']);
    expect(await messageRepository.countOpenMessages(builder)).toBe(0);
    expect(await messageRepository.countUnreadMessages(builder)).toBe(0);
  });

  // Two notes take four saves: each marked read, then each acknowledged.
  for (const [nth, step] of [
    [1, 'marks the first note read'],
    [2, 'marks the second note read'],
    [3, 'acknowledges the first note'],
    [4, 'acknowledges the second note'],
  ] as const) {
    it(`reads and acknowledges nothing when the save that ${step} fails`, async () => {
      const { messageRepository, send, wait } = await createStore();
      await send('Build the parser.');
      await send('Then the lexer.');
      const failure = new Error('The disk is full');
      messageRepository.failSave(nth, failure);

      const waiting = wait();

      await expect(waiting).rejects.toBe(failure);
      expect(await messageRepository.countUnreadMessages(builder)).toBe(2);
      expect(await messageRepository.countOpenMessages(builder)).toBe(2);
    });
  }

  it('tells no hold when the save of its told mark fails', async () => {
    const { messageRepository, wait } = await createStore();
    await messageRepository.save(
      Message.send({
        sender: builder,
        recipient: AgentName.create('coordinator'),
        kind: Kind.create('note'),
        ...delivered(Body.create('Ready for review.')),
        initialState: {
          state: 'held',
          hook: HookName.fromPrimitives('loop-guard'),
          reason: Reason.parse('Loop.').getOrThrow(),
          tellSender: true,
          hooksRun: [HookName.fromPrimitives('loop-guard')],
        },
        sentAt: now,
        idempotencyKey: Maybe.none(),
      }),
    );
    const failure = new Error('The disk is full');
    messageRepository.failSave(1, failure);

    const waiting = wait();

    await expect(waiting).rejects.toBe(failure);
    expect(await messageRepository.findUntoldHolds(builder, 10)).toHaveLength(1);
  });

  it("tells no hold when the save of a later hold's told mark fails", async () => {
    const { messageRepository, wait } = await createStore();
    await messageRepository.save(heldFromBuilder('One.'));
    await messageRepository.save(heldFromBuilder('Two.'));
    const failure = new Error('The disk is full');
    messageRepository.failSave(2, failure);

    const waiting = wait();

    await expect(waiting).rejects.toBe(failure);
    expect(await messageRepository.findUntoldHolds(builder, 10)).toHaveLength(2);
  });

  it('tells no rejection when the save of its told mark fails', async () => {
    const { messageRepository, wait } = await createStore();
    const rejected = heldFromBuilder('Rejected.');
    rejected.reject([]);
    await messageRepository.save(rejected);
    const failure = new Error('The disk is full');
    messageRepository.failSave(1, failure);

    const waiting = wait();

    await expect(waiting).rejects.toBe(failure);
    expect(await messageRepository.countUntoldHolds(builder)).toBe(1);
  });
});
