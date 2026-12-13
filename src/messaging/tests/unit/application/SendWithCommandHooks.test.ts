import { describe, expect, it, mock } from 'bun:test';
import type { GateHookRun } from '@/messaging/application/ports/CommandHooks';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { FakeCountingTransaction } from '@/messaging/tests/fakes/FakeCountingTransaction';
import { FakeFailingMessageRepository } from '@/messaging/tests/fakes/FakeFailingMessageRepository';
import { FakeRecordingMessageRepository } from '@/messaging/tests/fakes/FakeRecordingMessageRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-13T10:10:00.000Z');
const windowStart = new Date('2026-12-13T10:00:00.000Z');
const agents = ['lead', 'builder', 'reviewer', 'external-x'];

const answered = (text: string) =>
  HookReport.ended({ ending: { status: 0 }, stdout: new TextEncoder().encode(text), stderr: '' });
const allows = answered('');
const refuses = (reason: string) =>
  HookReport.ended({ ending: { status: 2 }, stdout: new Uint8Array(), stderr: reason });

type Answer = (command: GateHookRun) => HookReport | Promise<HookReport>;

// The use cases with every hook set to judge one send, over in-memory stores. The command hooks are
// a stub that answers each run, and may change the stores while the hooks run, between the send's
// two transactions; `plain` acts on the same stores with no hook.
const createWorld = (tables: HookTable[], answer: Answer = () => allows) => {
  const agentRepository = new InMemoryAgentRepository(
    agents.map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
  );
  const ports = {
    agentRepository,
    contactRepository: new InMemoryContactRepository(),
    messageRepository: new InMemoryMessageRepository(),
    refusalRepository: new InMemoryRefusalRepository(),
    clock: new FixedClock(now),
  };
  const transaction = new FakeCountingTransaction();
  const commandHooks = { run: mock(async (command: GateHookRun) => answer(command)) };
  const auditEvents = { publish: mock(), failed: mock() };
  const useCases = inMemoryUseCases({
    ...ports,
    transaction,
    commandHooks,
    auditEvents,
    hookSet: hookSetOf([{ name: 'loop-guard', off: true }, ...tables]),
  });
  return {
    ...ports,
    ...useCases,
    transaction,
    commandHooks,
    auditEvents,
    plain: inMemoryUseCases(ports),
  };
};

type World = ReturnType<typeof createWorld>;

const send = (to: string[], extra: object = {}) => ({
  sender: 'lead',
  token: tokenOf('lead'),
  to,
  kind: 'note',
  body: 'Ready for review.',
  ...extra,
});

const scan = (on: 'send' | 'deliver', extra: Partial<HookTable> = {}): HookTable => ({
  name: `scan-${on}`,
  on,
  run: ['/bin/scan'],
  ...extra,
});

const storedMessages = async ({ messageRepository }: World) =>
  (await messageRepository.findMessages(Maybe.none(), 1000)).map((message) =>
    message.toPrimitives(),
  );

const refusalsTo = ({ refusalRepository }: World, recipient: string) =>
  refusalRepository.countBetween(
    AgentName.create('lead'),
    AgentName.create(recipient),
    windowStart,
  );

const failureOf = (world: World) => world.sendMessage.execute(send(['builder'])).catch((e) => e);

describe('Sending with command hooks', () => {
  describe('the path a send takes', () => {
    it.each([
      ['no hook is declared', []],
      ['only built-in hooks match', [{ name: 'trusted', on: 'send', decide: 'accept' }]],
      ['the command hook guards another recipient', [scan('send', { to: 'external-*' })]],
    ] as [string, HookTable[]][])(
      'takes one transaction and runs no process when %s',
      async (_case, tables) => {
        const world = createWorld(tables);

        await world.sendMessage.execute(send(['builder']));

        expect(world.transaction.count()).toBe(1);
        expect(world.commandHooks.run).not.toHaveBeenCalled();
        expect(await storedMessages(world)).toHaveLength(1);
      },
    );

    it('takes two transactions when a command hook guards only one recipient of the send', async () => {
      const world = createWorld([scan('send', { to: 'reviewer' })]);

      await world.sendMessage.execute(send(['builder', 'reviewer']));

      expect(world.transaction.count()).toBe(2);
      expect(world.commandHooks.run).toHaveBeenCalledTimes(1);
    });

    it('makes no count for a rate hook whose filters do not match the message', async () => {
      const messageRepository = new FakeRecordingMessageRepository(new InMemoryMessageRepository());
      const world = createWorld([]);
      const { sendMessage } = inMemoryUseCases({
        agentRepository: world.agentRepository,
        messageRepository,
        hookSet: hookSetOf([
          { name: 'loop-guard', off: true },
          {
            name: 'burst',
            on: 'deliver',
            to: 'external-*',
            decide: 'hold',
            reason: 'Too many.',
            rate: { messages: 5, seconds: 60 },
          },
        ]),
      });

      await sendMessage.execute(send(['builder']));

      expect(messageRepository.counted()).toEqual([]);
    });

    it('runs each command hook its chains reach once, between two transactions', async () => {
      const world = createWorld([scan('send'), scan('deliver')]);

      await world.sendMessage.execute(send(['builder']));

      expect(world.transaction.count()).toBe(2);
      expect(world.commandHooks.run.mock.calls.map(([run]) => run.hook.name.value)).toEqual([
        'scan-send',
        'scan-deliver',
      ]);
      expect(await storedMessages(world)).toMatchObject([
        { recipient: 'builder', body: 'Ready for review.', state: 'unread' },
      ]);
    });

    it.each([
      ['an earlier refusal', { name: 'no', on: 'send', decide: 'refuse', reason: 'No.' }],
      ['an earlier accept', { name: 'yes', on: 'send', decide: 'accept' }],
    ] as [string, HookTable][])(
      'starts no process after %s ended the chain, in two transactions',
      async (_case, first) => {
        const world = createWorld([first, scan('send')]);

        await world.sendMessage.execute(send(['builder'])).catch(() => {});

        expect(world.transaction.count()).toBe(2);
        expect(world.commandHooks.run).not.toHaveBeenCalled();
      },
    );

    it('hands the hook the message as its chain left it, with the id the message is stored under', async () => {
      const world = createWorld([scan('send'), scan('deliver')], ({ hook }) =>
        hook.point === 'send'
          ? answered('{"decision":"allow","body":"Ready [redacted]."}')
          : allows,
      );

      const [receipt] = await world.sendMessage.execute(send(['builder']));

      const [, toDeliver] = world.commandHooks.run.mock.calls.map(([run]) => run.message);
      expect(toDeliver).toMatchObject({
        id: { value: receipt.id },
        conversation: { value: receipt.id },
        from: { value: 'lead' },
        to: { value: 'builder' },
        body: { value: 'Ready [redacted].' },
      });
      expect(toDeliver?.replyTo).toEqual(Maybe.none());
    });
  });

  describe('the second check', () => {
    type Change = [string, (world: World) => Promise<void>, string];
    const rotated = tokenHashOf('lead-rotated');
    const changes: Change[] = [
      [
        'the sender is removed',
        async ({ agentRepository }) => {
          const lead = (await agentRepository.findByName(AgentName.create('lead'))).getOrThrow();
          lead.remove();
          await agentRepository.save(lead);
        },
        'token_invalid',
      ],
      [
        "the sender's token is rotated",
        async ({ agentRepository }) => {
          const lead = (await agentRepository.findByName(AgentName.create('lead'))).getOrThrow();
          lead.rotateToken(rotated);
          await agentRepository.save(lead);
        },
        'token_invalid',
      ],
      [
        'the recipient is removed',
        async ({ agentRepository }) => {
          const builder = (
            await agentRepository.findByName(AgentName.create('builder'))
          ).getOrThrow();
          builder.remove();
          await agentRepository.save(builder);
        },
        'recipient_removed',
      ],
      [
        "the recipient leaves the sender's reach",
        async ({ plain }) => {
          await plain.setContacts.execute('lead', ['reviewer']);
        },
        'recipient_not_contact',
      ],
      [
        'the key is used meanwhile with other content',
        async ({ plain }) => {
          await plain.sendMessage.execute(
            send(['builder'], { idempotencyKey: 'k-1', body: 'Other.' }),
          );
        },
        'idempotency_key_conflict',
      ],
    ];

    it.each(changes)(
      'refuses when %s while the hooks run, storing nothing and leaving no record',
      async (_case, change, code) => {
        let world: World | undefined;
        world = createWorld([scan('send')], async () => {
          await change(world as World);
          return allows;
        });

        const sent = world.sendMessage.execute(send(['builder'], { idempotencyKey: 'k-1' }));

        await expect(sent).rejects.toMatchObject({ code });
        const after = await storedMessages(world);
        expect(after.filter((message) => message.body === 'Ready for review.')).toEqual([]);
        expect(await refusalsTo(world, 'builder')).toBe(0);
      },
    );

    it('answers the first receipt when the same send is stored while the hooks run', async () => {
      let world: World | undefined;
      let first: string | undefined;
      world = createWorld([scan('send')], async () => {
        const [receipt] = await (world as World).plain.sendMessage.execute(
          send(['builder'], { idempotencyKey: 'k-1' }),
        );
        first = receipt.id;
        return allows;
      });

      const [receipt] = await world.sendMessage.execute(
        send(['builder'], { idempotencyKey: 'k-1' }),
      );

      expect(receipt).toMatchObject({ id: first, replay: true });
      expect(await storedMessages(world)).toHaveLength(1);
      expect(await refusalsTo(world, 'builder')).toBe(0);
    });

    describe("lets a chain's refusal win", () => {
      const refusing: [string, HookReport, string][] = [
        ['a refusal', refuses('Holds a token.'), 'message_refused'],
        ['a failure closed at send', HookReport.notStarted(), 'hook_failed'],
      ];

      it.each(
        refusing.flatMap(([verdict, report, hookCode]) =>
          changes.map(([change, act]) => [verdict, change, report, act, hookCode] as const),
        ),
      )('with %s over a rule failing when %s', async (_verdict, _change, report, act, hookCode) => {
        let world: World | undefined;
        world = createWorld([scan('send')], async () => {
          await act(world as World);
          return report;
        });

        const sent = world.sendMessage.execute(send(['builder'], { idempotencyKey: 'k-1' }));

        await expect(sent).rejects.toMatchObject({ code: hookCode });
        const after = await storedMessages(world);
        expect(after.filter((message) => message.body === 'Ready for review.')).toEqual([]);
        expect(await refusalsTo(world, 'builder')).toBe(1);
      });

      it.each(refusing)(
        'with %s, except when the send turned out to be a replay',
        async (_verdict, report) => {
          let world: World | undefined;
          world = createWorld([scan('send')], async () => {
            await (world as World).plain.sendMessage.execute(
              send(['builder'], { idempotencyKey: 'k-1' }),
            );
            return report;
          });

          const [receipt] = await world.sendMessage.execute(
            send(['builder'], { idempotencyKey: 'k-1' }),
          );

          expect(receipt.replay).toBe(true);
          expect(await storedMessages(world)).toHaveLength(1);
          expect(await refusalsTo(world, 'builder')).toBe(0);
        },
      );
    });

    it('surfaces a failure of the store in the second run, storing nothing and leaving no record', async () => {
      const messageRepository = new FakeFailingMessageRepository();
      const world = createWorld([scan('send')]);
      const failing = inMemoryUseCases({
        agentRepository: world.agentRepository,
        messageRepository,
        refusalRepository: world.refusalRepository,
        commandHooks: world.commandHooks,
        hookSet: hookSetOf([scan('send')]),
      });
      messageRepository.failSave(1, new Error('The disk is full.'));

      const sent = failing.sendMessage.execute(send(['builder']));

      await expect(sent).rejects.toThrow('The disk is full.');
      expect(await messageRepository.findMessages(Maybe.none(), 10)).toEqual([]);
      expect(await refusalsTo(world, 'builder')).toBe(0);
    });
  });

  describe('a send to several agents', () => {
    it('runs the chains of its messages at the same time', async () => {
      let started = 0;
      let release: () => void = () => {};
      const both = new Promise<void>((resolve) => {
        release = resolve;
      });
      const world = createWorld([scan('send')], async () => {
        started += 1;
        if (started === 2) {
          release();
        }
        // A send that ran its chains one after another would wait here for good: fail it on its own.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const tooLate = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('The chains of the send ran one after another.')),
            1_000,
          );
        });
        await Promise.race([both, tooLate]);
        clearTimeout(timer);
        return allows;
      });

      const receipts = await world.sendMessage.execute(send(['builder', 'reviewer']));

      expect(receipts.map(({ to }) => to)).toEqual(['builder', 'reviewer']);
      expect(world.commandHooks.run).toHaveBeenCalledTimes(2);
    });

    it('is refused for the recipient whose chain refused, in the order of to', async () => {
      const world = createWorld([scan('send')], ({ message }) =>
        message.to.value === 'reviewer' ? refuses('Not for review.') : allows,
      );

      const sent = world.sendMessage.execute(send(['builder', 'reviewer']));

      await expect(sent).rejects.toMatchObject({
        code: 'message_refused',
        details: { hook: 'scan-send', reason: 'Not for review.', to: 'reviewer' },
      });
      expect(await storedMessages(world)).toEqual([]);
      expect(await refusalsTo(world, 'reviewer')).toBe(1);
      expect(await refusalsTo(world, 'builder')).toBe(0);
    });
  });

  describe('a retry after a rewrite', () => {
    const rewritingFor = (recipient: string) => (command: GateHookRun) =>
      command.message.to.value === recipient
        ? answered('{"decision":"allow","body":"Ready for [redacted]."}')
        : allows;

    it('marks the first message of the send when only a later chain rewrote', async () => {
      const world = createWorld([scan('send')], rewritingFor('reviewer'));

      await world.sendMessage.execute(send(['builder', 'reviewer'], { idempotencyKey: 'k-1' }));

      expect(await storedMessages(world)).toMatchObject([
        { recipient: 'builder', body: 'Ready for review.', rewritten: true },
        { recipient: 'reviewer', body: 'Ready for [redacted].' },
      ]);
      expect((await storedMessages(world))[1]).not.toHaveProperty('rewritten');
    });

    it.each([
      ['a faithful retry', 'Ready for review.'],
      ['a retry with another body', 'Ready for a second review.'],
    ])('answers %s with every first receipt', async (_case, body) => {
      const world = createWorld([scan('send')], rewritingFor('reviewer'));
      const first = await world.sendMessage.execute(
        send(['builder', 'reviewer'], { idempotencyKey: 'k-1' }),
      );

      const retried = await world.sendMessage.execute(
        send(['builder', 'reviewer'], { idempotencyKey: 'k-1', body }),
      );

      expect(retried.map(({ id, replay }) => ({ id, replay }))).toEqual(
        first.map(({ id }) => ({ id, replay: true })),
      );
    });

    it('refuses a retry with another body when no hook rewrote', async () => {
      const world = createWorld([scan('send')]);
      await world.sendMessage.execute(send(['builder', 'reviewer'], { idempotencyKey: 'k-1' }));

      const retried = world.sendMessage.execute(
        send(['builder', 'reviewer'], { idempotencyKey: 'k-1', body: 'Other.' }),
      );

      await expect(retried).rejects.toMatchObject({ code: 'idempotency_key_conflict' });
    });
  });

  describe('a deliver hook that rewrites and marks', () => {
    it('gives the recipient the delivered body and trust mark, and its sender the body as the send gate left it', async () => {
      const world = createWorld([scan('send'), scan('deliver')], ({ hook }) =>
        hook.point === 'send'
          ? answered('{"decision":"allow","body":"Ready [redacted]."}')
          : answered('{"decision":"allow","body":"[data] Ready [redacted].","trust":"untrusted"}'),
      );
      const [receipt] = await world.sendMessage.execute(send(['builder']));

      const delivered = await world.readMessages.execute('builder', tokenOf('builder'), [
        receipt.id,
      ]);
      const own = await world.readMessages.execute('lead', tokenOf('lead'), [receipt.id]);

      expect(delivered.messages).toMatchObject([
        { trust: 'untrusted', body: '[data] Ready [redacted].' },
      ]);
      expect(own.messages).toMatchObject([{ body: 'Ready [redacted].' }]);
      expect(own.messages[0]).not.toHaveProperty('trust');
    });
  });

  describe('a command hook that fails', () => {
    const failing = (on: 'send' | 'deliver', extra: Partial<HookTable> = {}) =>
      createWorld([scan(on, extra)], () => HookReport.timedOut(5000));

    it('refuses at send when it fails closed, with hook_failed naming the hook, and one record', async () => {
      const world = failing('send');

      const failure = await failureOf(world);

      expect(failure).toMatchObject({
        code: 'hook_failed',
        message:
          'The hook scan-send could not check this message, so no message was stored. Send it again once, and tell your operator if it fails again.',
        details: { hook: 'scan-send' },
      });
      expect(await storedMessages(world)).toEqual([]);
      expect(await refusalsTo(world, 'builder')).toBe(1);
    });

    it('names no hook in hook_failed when its tell_sender is false', async () => {
      const world = failing('send', { tell_sender: false });

      const failure = await failureOf(world);

      expect(failure).toMatchObject({
        code: 'hook_failed',
        message:
          'A hook could not check this message, so no message was stored. Send it again once, and tell your operator if it fails again.',
      });
      expect(failure.details).toEqual({});
    });

    it('names no hook, reason or recipient in message_refused when a refusing hook has tell_sender false', async () => {
      const world = createWorld([scan('deliver')], () => refuses('Injection.'));

      const failure = await failureOf(world);

      expect(failure).toMatchObject({ code: 'message_refused' });
      expect(failure.details).toEqual({});
    });

    it('holds at deliver when it fails closed, with the fixed reason, and gives the sender its receipt', async () => {
      const world = failing('deliver');

      const [receipt] = await world.sendMessage.execute(send(['builder']));

      expect(receipt.replay).toBe(false);
      expect(await storedMessages(world)).toMatchObject([
        {
          hold: {
            state: 'held',
            hook: 'scan-deliver',
            reason: 'The hook scan-deliver failed: timed out after 5000 ms.',
          },
        },
      ]);
    });

    it.each(['send', 'deliver'] as const)(
      'lets the message through at %s, unchanged, when it fails open',
      async (on) => {
        const world = failing(on, { on_failure: 'open' });

        await world.sendMessage.execute(send(['builder']));

        const [stored] = await storedMessages(world);
        expect(stored).toMatchObject({ body: 'Ready for review.', state: 'unread' });
        expect(stored).not.toHaveProperty('hold');
      },
    );

    it.each([
      ['send', 'closed'],
      ['send', 'open'],
      ['deliver', 'closed'],
      ['deliver', 'open'],
    ] as const)('hands its failure at %s under %s to the audit events', async (on, onFailure) => {
      const world = failing(on, { on_failure: onFailure });

      await world.sendMessage.execute(send(['builder'])).catch(() => {});

      expect(world.auditEvents.failed.mock.calls).toEqual([
        [
          {
            hook: HookName.parse(`scan-${on}`).getOrThrow(),
            cause: 'timed out after 5000 ms',
            onFailure,
          },
        ],
      ]);
    });

    it.each([
      ['an allow', allows],
      ['a refusal', refuses('No.')],
    ])('hands nothing to the audit events for %s', async (_case, report) => {
      const world = createWorld([scan('send')], () => report);

      await world.sendMessage.execute(send(['builder'])).catch(() => {});

      expect(world.auditEvents.failed).not.toHaveBeenCalled();
    });
  });
});
