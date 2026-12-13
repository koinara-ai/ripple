import { describe, expect, it, mock } from 'bun:test';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FakeCountingTransaction } from '@/messaging/tests/fakes/FakeCountingTransaction';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-13T10:10:00.000Z');
const windowStart = new Date('2026-12-13T10:00:00.000Z');

const answered = (text: string) =>
  HookReport.ended({ ending: { status: 0 }, stdout: new TextEncoder().encode(text), stderr: '' });
const allows = answered('');
const refuses = (reason: string) =>
  HookReport.ended({ ending: { status: 2 }, stdout: new Uint8Array(), stderr: reason });

const scan: HookTable = { name: 'scan', on: 'send', run: ['/bin/scan'] };

type Answer = (command: CommandHookRun) => HookReport | Promise<HookReport>;

// The lead asks the builder a question with no hook; the builder's replies then meet the hooks.
// The command hooks are a stub that may change the stores between the reply's two transactions;
// `plain` acts on the same stores with no hook, and `holding` holds every answer.
const askedWith = async (tables: HookTable[], answer: Answer = () => allows) => {
  const ports = {
    agentRepository: new InMemoryAgentRepository(
      ['lead', 'builder'].map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
    ),
    messageRepository: new InMemoryMessageRepository(),
    refusalRepository: new InMemoryRefusalRepository(),
    clock: new FixedClock(now),
  };
  const plain = inMemoryUseCases(ports);
  const [question] = await plain.sendMessage.execute({
    sender: 'lead',
    token: tokenOf('lead'),
    to: ['builder'],
    kind: 'question',
    body: 'Which parser?',
  });
  const transaction = new FakeCountingTransaction();
  const commandHooks = { run: mock(async (command: CommandHookRun) => answer(command)) };
  return {
    ...ports,
    question: question.id,
    transaction,
    commandHooks,
    plain,
    holding: inMemoryUseCases({
      ...ports,
      hookSet: hookSetOf([
        { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
      ]),
    }),
    ...inMemoryUseCases({ ...ports, transaction, commandHooks, hookSet: hookSetOf(tables) }),
  };
};

type World = Awaited<ReturnType<typeof askedWith>>;

const answer = (question: string, extra: object = {}) => ({
  replier: 'builder',
  token: tokenOf('builder'),
  message: question,
  kind: 'answer',
  body: 'The fast one.',
  idempotencyKey: 'a-1',
  ...extra,
});

const refusalsOf = ({ refusalRepository }: World) =>
  refusalRepository.countBetween(
    AgentName.create('builder'),
    AgentName.create('lead'),
    windowStart,
  );

const questionOf = async ({ messageRepository, question }: World) =>
  (await messageRepository.findById(MessageId.create(question, 'id'))).getOrThrow().toPrimitives();

describe('Replying with command hooks', () => {
  it('takes one transaction and runs no process when no command hook matches', async () => {
    const world = await askedWith([{ ...scan, kind: 'note' }]);

    await world.replyToMessage.execute(answer(world.question));

    expect(world.transaction.count()).toBe(1);
    expect(world.commandHooks.run).not.toHaveBeenCalled();
  });

  it('runs its command hook between two transactions, on the reply as it will be stored', async () => {
    const world = await askedWith([scan]);

    const receipt = await world.replyToMessage.execute(answer(world.question));

    expect(world.transaction.count()).toBe(2);
    const [[run]] = world.commandHooks.run.mock.calls as [[CommandHookRun]];
    expect(run.message).toMatchObject({
      id: { value: receipt.id },
      conversation: { value: world.question },
      from: { value: 'builder' },
      to: { value: 'lead' },
    });
    expect(run.message.replyTo.getOrThrow().value).toBe(world.question);
    expect((await questionOf(world)).question).toEqual({ state: 'answered', answer: receipt.id });
  });

  // A competing change made while the hook runs, the refusal it gives the reply, and the question
  // as that change left it, which the refused reply must not move.
  // The refusal's details may name the competing reply, which only the store knows.
  type Change = [
    string,
    (world: World) => Promise<void>,
    string,
    (competing: string) => object,
    object,
  ];
  const other = (question: string, extra: object = {}) =>
    answer(question, { idempotencyKey: 'a-0', body: 'Another answer.', ...extra });
  const changes: Change[] = [
    [
      'the replier is removed',
      async ({ agentRepository }) => {
        const builder = (
          await agentRepository.findByName(AgentName.create('builder'))
        ).getOrThrow();
        builder.remove();
        await agentRepository.save(builder);
      },
      'token_invalid',
      () => ({}),
      { state: 'unread', question: { state: 'pending' } },
    ],
    [
      'the asker is removed',
      async ({ plain }) => {
        await plain.removeAgent.execute('lead');
      },
      'question_abandoned',
      () => ({ cause: 'removed', removed: 'lead' }),
      { state: 'unread', question: { state: 'abandoned', cause: 'removed' } },
    ],
    [
      'the question is answered',
      async ({ plain, question }) => {
        await plain.replyToMessage.execute(other(question));
      },
      'question_answered',
      (competing) => ({ answer: competing }),
      { state: 'acknowledged', question: { state: 'answered' } },
    ],
    [
      'the question is withdrawn',
      async ({ plain, question }) => {
        await plain.withdrawQuestion.execute('lead', tokenOf('lead'), question);
      },
      'question_abandoned',
      () => ({ cause: 'withdrawn' }),
      { state: 'unread', question: { state: 'abandoned', cause: 'withdrawn' } },
    ],
    [
      'an answer is held',
      async ({ holding, question }) => {
        await holding.replyToMessage.execute(other(question));
      },
      'answer_held',
      (competing) => ({ answer: competing }),
      { state: 'acknowledged', question: { state: 'pending' }, heldAnswer: expect.any(String) },
    ],
    [
      'the key is used meanwhile with other content',
      async ({ plain, question }) => {
        await plain.replyToMessage.execute(
          other(question, { idempotencyKey: 'a-1', kind: 'note' }),
        );
      },
      'idempotency_key_conflict',
      () => ({}),
      { state: 'acknowledged', question: { state: 'pending' } },
    ],
  ];

  const repliesStored = async ({ messageRepository }: World) =>
    (await messageRepository.findMessages(Maybe.none(), 100)).filter(
      (message) => message.toPrimitives().body === 'The fast one.',
    );

  it.each(changes)(
    'refuses when %s while the hook runs, storing no reply and leaving no record',
    async (_case, change, code, details, questionAfter) => {
      let world: World | undefined;
      world = await askedWith([scan], async () => {
        await change(world as World);
        return allows;
      });

      const replied = world.replyToMessage.execute(answer(world.question));

      const failure = await replied.catch((error: unknown) => error);
      const competing = (await world.messageRepository.findMessages(Maybe.none(), 100))
        .map((message) => message.toPrimitives())
        .find((message) => message.body === 'Another answer.');
      expect(failure).toMatchObject({ code, details: details(competing?.id ?? '') });
      expect(await repliesStored(world)).toEqual([]);
      expect(await questionOf(world)).toMatchObject(questionAfter);
      expect(await refusalsOf(world)).toBe(0);
    },
  );

  const refusing = [
    ['a refusal', refuses('Leaks a path.'), 'message_refused'],
    ['a failure closed at send', HookReport.notStarted(), 'hook_failed'],
  ] as const;

  it.each(
    refusing.flatMap(([verdict, report, code]) =>
      changes.map(
        ([change, act, , , questionAfter]) =>
          [verdict, change, report, act, code, questionAfter] as const,
      ),
    ),
  )(
    'lets %s win over a rule failing when %s, storing no reply',
    async (_verdict, _change, report, act, code, questionAfter) => {
      let world: World | undefined;
      world = await askedWith([scan], async () => {
        await act(world as World);
        return report;
      });

      const replied = world.replyToMessage.execute(answer(world.question));

      await expect(replied).rejects.toMatchObject({ code });
      expect(await repliesStored(world)).toEqual([]);
      expect(await questionOf(world)).toMatchObject(questionAfter);
      expect(await refusalsOf(world)).toBe(1);
    },
  );

  it('refuses a retry with another body when no hook rewrote, in its first run, before any hook runs', async () => {
    const world = await askedWith([scan]);
    await world.replyToMessage.execute(answer(world.question));

    const retried = world.replyToMessage.execute(answer(world.question, { body: 'Another.' }));

    await expect(retried).rejects.toMatchObject({ code: 'idempotency_key_conflict' });
    expect(world.transaction.count()).toBe(3);
    expect(world.commandHooks.run).toHaveBeenCalledTimes(1);
  });

  it('answers the first receipt when the same reply is stored while its hook runs', async () => {
    let world: World | undefined;
    let first: string | undefined;
    world = await askedWith([scan], async () => {
      first = (
        await (world as World).plain.replyToMessage.execute(answer((world as World).question))
      ).id;
      return allows;
    });

    const receipt = await world.replyToMessage.execute(answer(world.question));

    expect(receipt).toMatchObject({ id: first, replay: true });
    expect(await repliesStored(world)).toHaveLength(1);
  });

  it('answers the first receipt when the same reply is stored while its refusing hook runs', async () => {
    let world: World | undefined;
    let first: string | undefined;
    world = await askedWith([scan], async () => {
      first = (
        await (world as World).plain.replyToMessage.execute(answer((world as World).question))
      ).id;
      return refuses('Leaks a path.');
    });

    const receipt = await world.replyToMessage.execute(answer(world.question));

    expect(receipt).toMatchObject({ id: first, replay: true });
    expect(await repliesStored(world)).toHaveLength(1);
    expect(await refusalsOf(world)).toBe(0);
  });

  it('gives the asker the reply a deliver hook rewrote and marked, and the replier its reply as the send gate left it', async () => {
    const world = await askedWith([{ name: 'wrap', on: 'deliver', run: ['/bin/wrap'] }], () =>
      answered('{"decision":"allow","body":"[data] The fast one.","trust":"untrusted"}'),
    );
    const receipt = await world.replyToMessage.execute(answer(world.question));

    const asker = await world.readMessages.execute('lead', tokenOf('lead'), [receipt.id]);
    const replier = await world.readMessages.execute('builder', tokenOf('builder'), [receipt.id]);

    expect(asker.messages).toMatchObject([{ trust: 'untrusted', body: '[data] The fast one.' }]);
    expect(replier.messages).toMatchObject([{ body: 'The fast one.' }]);
    expect(replier.messages[0]).not.toHaveProperty('trust');
  });

  describe('a retry after a rewrite', () => {
    const rewriting = () => answered('{"decision":"allow","body":"The [redacted] one."}');

    it('marks the reply itself, and answers a faithful retry and one with another body with its receipt', async () => {
      const world = await askedWith([scan], rewriting);
      const first = await world.replyToMessage.execute(answer(world.question));

      const faithful = await world.replyToMessage.execute(answer(world.question));
      const other = await world.replyToMessage.execute(
        answer(world.question, { body: 'Another.' }),
      );

      const reply = (await world.messageRepository.findById(MessageId.create(first.id, 'id')))
        .getOrThrow()
        .toPrimitives();
      expect(reply).toMatchObject({ body: 'The [redacted] one.', rewritten: true });
      expect([faithful, other].map(({ id, replay }) => ({ id, replay }))).toEqual([
        { id: first.id, replay: true },
        { id: first.id, replay: true },
      ]);
    });
  });
});
