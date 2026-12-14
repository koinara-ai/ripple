import { describe, expect, it, mock } from 'bun:test';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FakeCountingTransaction } from '@/messaging/tests/fakes/FakeCountingTransaction';
import { FakeFailingMessageRepository } from '@/messaging/tests/fakes/FakeFailingMessageRepository';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-13T10:10:00.000Z');

const answered = (text: string) =>
  HookReport.ended({ ending: { status: 0 }, stdout: new TextEncoder().encode(text), stderr: '' });
const allows = answered('');

// Holds every message for the reviewer before the command hook can run on it.
const holdForReviewer: HookTable = {
  name: 'review',
  on: 'deliver',
  to: 'reviewer',
  decide: 'hold',
  reason: 'Look first.',
};
const scan: HookTable = { name: 'scan', on: 'deliver', run: ['/bin/scan'] };

type Answer = (command: CommandHookRun) => HookReport | Promise<HookReport>;

// A send held by `review`, then released through the remaining hooks; the stub answers each run
// of a command hook, and may change the stores between the release's two transactions.
const heldWith = async (tables: HookTable[], answer: Answer, to = ['reviewer']) => {
  const ports = {
    agentRepository: new InMemoryAgentRepository(
      ['lead', 'builder', 'reviewer'].map((name) =>
        Agent.register(AgentName.create(name), tokenHashOf(name)),
      ),
    ),
    messageRepository: new InMemoryMessageRepository(),
    clock: new FixedClock(now),
    hookSet: hookSetOf([{ name: 'loop-guard', off: true }, holdForReviewer, ...tables]),
  };
  const receipts = await inMemoryUseCases({
    ...ports,
    commandHooks: { run: mock(async () => allows) },
  }).sendMessage.execute({
    sender: 'lead',
    token: tokenOf('lead'),
    to,
    kind: 'note',
    body: 'Ready for review.',
    idempotencyKey: 'k-1',
  });
  const transaction = new FakeCountingTransaction();
  const commandHooks = { run: mock(async (command: CommandHookRun) => answer(command)) };
  const held = receipts.find((receipt) => receipt.to === 'reviewer')?.id ?? '';
  return {
    ...ports,
    receipts,
    held,
    transaction,
    commandHooks,
    plain: inMemoryUseCases(ports),
    ...inMemoryUseCases({ ...ports, transaction, commandHooks }),
  };
};

type World = Awaited<ReturnType<typeof heldWith>>;

const stored = async ({ messageRepository }: World, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();

describe('Releasing with command hooks', () => {
  it('takes one transaction and runs no process when the remaining hooks are built in', async () => {
    const world = await heldWith([{ name: 'fine', on: 'deliver', decide: 'accept' }], () => allows);

    await world.releaseHeldMessage.execute(world.held);

    expect(world.transaction.count()).toBe(1);
    expect(world.commandHooks.run).not.toHaveBeenCalled();
  });

  it('runs a remaining command hook between two transactions, never the hook that held it', async () => {
    const world = await heldWith([scan], () => allows);

    const decision = await world.releaseHeldMessage.execute(world.held);

    expect(decision).toEqual({ id: world.held, state: 'unread' });
    expect(world.transaction.count()).toBe(2);
    expect(world.commandHooks.run.mock.calls.map(([run]) => run.hook.name.value)).toEqual(['scan']);
    expect(await stored(world, world.held)).toMatchObject({
      hold: { state: 'released', hooksRun: ['review', 'scan'] },
    });
  });

  it.each([
    [
      'the operator rejects it',
      async ({ plain, held }: World) => {
        await plain.rejectHeldMessage.execute(held);
      },
    ],
    [
      'its recipient is removed',
      async ({ plain }: World) => {
        await plain.removeAgent.execute('reviewer');
      },
    ],
  ])('refuses with message_not_held when %s while the hook runs', async (_case, change) => {
    let world: World | undefined;
    world = await heldWith([scan], async () => {
      await change(world as World);
      return answered('{"decision":"allow","body":"Ready [redacted]."}');
    });

    const released = world.releaseHeldMessage.execute(world.held);

    await expect(released).rejects.toMatchObject({ code: 'message_not_held' });
    expect(await stored(world, world.held)).toMatchObject({
      body: 'Ready for review.',
      hold: { state: 'rejected', hooksRun: ['review'] },
    });
  });

  it('keeps the trust mark a message was held with when its remaining hooks set none', async () => {
    const world = await heldWith([], () => allows);
    const held = await world.messageRepository.findById(MessageId.create(world.held, 'id'));
    await world.messageRepository.save(
      Message.fromPrimitives({ ...held.getOrThrow().toPrimitives(), trust: 'untrusted' }),
    );

    await world.releaseHeldMessage.execute(world.held);

    expect(await stored(world, world.held)).toMatchObject({ trust: 'untrusted' });
  });

  it('applies nothing when a competing release held the message again while its hooks ran, and answers the current hold', async () => {
    let world: World | undefined;
    world = await heldWith([scan], async () => {
      const current = world as World;
      const competing = inMemoryUseCases({
        ...current,
        hookSet: hookSetOf([
          { name: 'loop-guard', off: true },
          holdForReviewer,
          { name: 'scan', on: 'deliver', decide: 'hold', reason: 'Held again.' },
        ]),
      });
      await competing.releaseHeldMessage.execute(current.held);
      return answered('{"decision":"allow","body":"[data] Ready.","trust":"untrusted"}');
    });

    const decision = await world.releaseHeldMessage.execute(world.held);

    expect(decision).toEqual({
      id: world.held,
      state: 'held',
      hook: 'scan',
      reason: 'Held again.',
    });
    const after = await stored(world, world.held);
    expect(after).toMatchObject({
      body: 'Ready for review.',
      hold: { state: 'held', hook: 'scan', hooksRun: ['review', 'scan'] },
    });
    expect(after).not.toHaveProperty('trust');
  });

  it('runs no hook on a message no longer held, refusing it with message_not_held', async () => {
    const world = await heldWith([scan], () => allows);
    await world.plain.rejectHeldMessage.execute(world.held);

    const released = world.releaseHeldMessage.execute(world.held);

    await expect(released).rejects.toMatchObject({ code: 'message_not_held' });
    expect(world.commandHooks.run).not.toHaveBeenCalled();
    expect(await stored(world, world.held)).toMatchObject({
      hold: { state: 'rejected', hooksRun: ['review'] },
    });
  });

  it('holds the message again with the body a remaining hook rewrote, marks its key holder, and a faithful retry gets the first receipts', async () => {
    const world = await heldWith(
      [scan, { ...scan, name: 'judge' }],
      ({ hook }) =>
        hook.name.value === 'scan'
          ? answered('{"decision":"allow","body":"[data] Ready."}')
          : answered('{"decision":"hold","reason":"Ask a human."}'),
      ['builder', 'reviewer'],
    );
    const [first] = world.receipts;

    const decision = await world.releaseHeldMessage.execute(world.held);

    expect(decision).toMatchObject({ state: 'held', hook: 'judge' });
    expect(await stored(world, world.held)).toMatchObject({
      body: '[data] Ready.',
      senderBody: 'Ready for review.',
    });
    expect(await stored(world, first.id)).toMatchObject({ rewritten: true });
    const retried = await world.plain.sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['builder', 'reviewer'],
      kind: 'note',
      body: 'Ready for review.',
      idempotencyKey: 'k-1',
    });
    expect(retried.map(({ replay }) => replay)).toEqual([true, true]);
  });

  it('marks nothing and keeps the body when a later remaining hook refuses after one rewrote', async () => {
    const world = await heldWith([scan, { ...scan, name: 'judge' }], ({ hook }) =>
      hook.name.value === 'scan'
        ? answered('{"decision":"allow","body":"[data] Ready."}')
        : answered('{"decision":"refuse","reason":"Injection."}'),
    );

    const decision = await world.releaseHeldMessage.execute(world.held);

    expect(decision).toMatchObject({ state: 'rejected', hook: 'judge' });
    const rejected = await stored(world, world.held);
    expect(rejected).toMatchObject({ body: 'Ready for review.' });
    expect(rejected).not.toHaveProperty('rewritten');
  });

  it('keeps the body, trust mark and sender copy the remaining hooks left, and marks the released message when it holds the key', async () => {
    const world = await heldWith([scan], () =>
      answered('{"decision":"allow","body":"[data] Ready.","trust":"untrusted"}'),
    );

    await world.releaseHeldMessage.execute(world.held);

    expect(await stored(world, world.held)).toMatchObject({
      body: '[data] Ready.',
      trust: 'untrusted',
      senderBody: 'Ready for review.',
      rewritten: true,
    });
  });

  it('marks the first message of its send, which holds the key, when it was sent with another', async () => {
    const world = await heldWith(
      [scan],
      () => answered('{"decision":"allow","body":"[data] Ready."}'),
      ['builder', 'reviewer'],
    );
    const [first] = world.receipts;

    await world.releaseHeldMessage.execute(world.held);

    expect(await stored(world, first.id)).toMatchObject({ rewritten: true });
    expect(await stored(world, world.held)).not.toHaveProperty('rewritten');
  });

  it('surfaces a failure to save the first message of its send, releasing nothing', async () => {
    const world = await heldWith(
      [scan],
      () => answered('{"decision":"allow","body":"[data] Ready."}'),
      ['builder', 'reviewer'],
    );
    const failing = new FakeFailingMessageRepository(world.messageRepository);
    const { releaseHeldMessage } = inMemoryUseCases({
      ...world,
      messageRepository: failing,
      commandHooks: world.commandHooks,
    });
    failing.failSave(1, new Error('The disk is full.'));

    const released = releaseHeldMessage.execute(world.held);

    await expect(released).rejects.toThrow('The disk is full.');
    expect(await stored(world, world.held)).toMatchObject({ hold: { state: 'held' } });
    expect(await stored(world, world.receipts[0].id)).not.toHaveProperty('rewritten');
  });

  it('lets a faithful retry of a send its release rewrote get the first receipts', async () => {
    const world = await heldWith(
      [scan],
      () => answered('{"decision":"allow","body":"[data] Ready."}'),
      ['builder', 'reviewer'],
    );
    await world.releaseHeldMessage.execute(world.held);

    const retried = await world.plain.sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['builder', 'reviewer'],
      kind: 'note',
      body: 'Ready for review.',
      idempotencyKey: 'k-1',
    });

    expect(retried.map(({ replay }) => replay)).toEqual([true, true]);
  });

  it.each([
    ['refuses', answered('{"decision":"refuse","reason":"Injection."}'), 'rejected', 'Injection.'],
    ['holds', answered('{"decision":"hold","reason":"Ask a human."}'), 'held', 'Ask a human.'],
    ['fails closed', HookReport.notStarted(), 'held', 'The hook scan failed: could not start.'],
  ] as const)(
    'decides as a remaining command hook that %s says',
    async (_case, report, state, reason) => {
      const world = await heldWith([scan], () => report);

      const decision = await world.releaseHeldMessage.execute(world.held);

      expect(decision).toEqual({ id: world.held, state, hook: 'scan', reason });
      expect(await stored(world, world.held)).toMatchObject({ body: 'Ready for review.' });
    },
  );

  it('releases the message unchanged when a remaining command hook fails open', async () => {
    const world = await heldWith([{ ...scan, on_failure: 'open' }], () => HookReport.notStarted());

    const decision = await world.releaseHeldMessage.execute(world.held);

    expect(decision).toEqual({ id: world.held, state: 'unread' });
    const released = await stored(world, world.held);
    expect(released).toMatchObject({ body: 'Ready for review.' });
    expect(released).not.toHaveProperty('rewritten');
    expect(Maybe.fromNullable(released.trust)).toEqual(Maybe.none());
  });
});

// The lead is scoped with the reviewer and the builder; its message to the reviewer is held, then
// released through `scan`. The pair is dropped just before the k-th transaction the release opens.
describe('Releasing while the pair of the message is dropped', () => {
  const world = async () => {
    const contactRepository = new InMemoryContactRepository();
    const messageRepository = new InMemoryMessageRepository();
    const ports = {
      agentRepository: new InMemoryAgentRepository(
        ['lead', 'builder', 'reviewer'].map((name) =>
          Agent.register(AgentName.create(name), tokenHashOf(name)),
        ),
      ),
      contactRepository,
      messageRepository,
      clock: new FixedClock(now),
      hookSet: hookSetOf([{ name: 'loop-guard', off: true }, holdForReviewer, scan]),
      commandHooks: { run: mock(async () => allows) },
    };
    const sending = inMemoryUseCases(ports);
    await sending.setContacts.execute('lead', ['reviewer', 'builder']);
    const [receipt] = await sending.sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['reviewer'],
      kind: 'note',
      body: 'Ready for review.',
    });
    const transaction = new FakeInterleavedTransaction(new ImmediateTransaction());
    return {
      held: receipt.id,
      commandHooks: ports.commandHooks,
      contactRepository,
      messageRepository,
      transaction,
      ...inMemoryUseCases({ ...ports, transaction }),
    };
  };

  it('refuses the release in its committing transaction, whichever transaction the drop precedes', async () => {
    const dryRun = await world();
    await dryRun.releaseHeldMessage.execute(dryRun.held);
    const transactions = Array.from({ length: dryRun.transaction.opened }, (_, index) => index + 1);

    const outcomes = await Promise.all(
      transactions.map(async (before) => {
        const released = await world();
        released.transaction.interleave(before, () =>
          released.contactRepository.replace(AgentName.create('lead'), [
            AgentName.create('builder'),
          ]),
        );
        const code = await released.releaseHeldMessage.execute(released.held).then(
          ({ state }) => state,
          (error: { code: string }) => error.code,
        );
        const message = (
          await released.messageRepository.findById(MessageId.create(released.held, 'id'))
        ).getOrThrow();
        return { code, hold: message.toPrimitives().hold?.state };
      }),
    );

    expect(transactions).toEqual([1, 2]);
    expect(outcomes).toEqual(
      transactions.map(() => ({ code: 'recipient_not_contact', hold: 'held' })),
    );
  });

  it('runs no remaining hook when the pair was dropped before the release', async () => {
    const released = await world();
    await released.contactRepository.replace(AgentName.create('lead'), [
      AgentName.create('builder'),
    ]);
    const runsBefore = released.commandHooks.run.mock.calls.length;

    const code = await released.releaseHeldMessage.execute(released.held).then(
      ({ state }) => state,
      (error: { code: string }) => error.code,
    );

    expect(code).toBe('recipient_not_contact');
    expect(released.commandHooks.run.mock.calls.length).toBe(runsBefore);
  });

  it('refuses for reach in the committing transaction, over a remaining hook that refuses, when the pair drops while the hook runs', async () => {
    const released = await world();
    released.commandHooks.run.mockImplementation(async () =>
      answered('{"decision":"refuse","reason":"Not now."}'),
    );
    released.transaction.interleave(2, () =>
      released.contactRepository.replace(AgentName.create('lead'), [AgentName.create('builder')]),
    );

    const code = await released.releaseHeldMessage.execute(released.held).then(
      ({ state }) => state,
      (error: { code: string }) => error.code,
    );
    const message = (
      await released.messageRepository.findById(MessageId.create(released.held, 'id'))
    ).getOrThrow();

    expect(code).toBe('recipient_not_contact');
    expect(message.toPrimitives().hold?.state).toBe('held');
  });
});
