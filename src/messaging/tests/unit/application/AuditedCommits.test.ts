import { describe, expect, it, mock } from 'bun:test';
import type { PublishedEvent } from '@/messaging/application/ports/AuditEvents';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import {
  InMemoryMessageRepository,
  type MessageRepository,
} from '@/messaging/domain/repositories/MessageRepository';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import type { MessagingPorts } from '@/messaging/infrastructure/MessagingFactory';
import { FakeFailingCommitTransaction } from '@/messaging/tests/fakes/FakeFailingCommitTransaction';
import { FakeFailingMessageRepository } from '@/messaging/tests/fakes/FakeFailingMessageRepository';
import { FakeFailingRefusalRepository } from '@/messaging/tests/fakes/FakeFailingRefusalRepository';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const now = new Date('2026-12-13T10:10:00.000Z');
const agents = ['lead', 'builder', 'reviewer', 'tester'];

const allows = HookReport.ended({ ending: { status: 0 }, stdout: new Uint8Array(), stderr: '' });

type Answer = (command: CommandHookRun) => Promise<HookReport>;

const holdFor = (to: string, name = 'review', reason = 'Check it.'): HookTable => ({
  name,
  on: 'deliver',
  to,
  decide: 'hold',
  reason,
});

const refuseFor = (to: string, name = 'outside'): HookTable => ({
  name,
  on: 'send',
  to,
  decide: 'refuse',
  reason: 'Not to this agent.',
});

const commandAt = (on: 'send' | 'deliver', name = `scan-${on}`): HookTable => ({
  name,
  on,
  run: ['/bin/scan'],
});

// The use cases with the hooks given, over in-memory stores, and a spy on the audit-events port.
// `plain` acts on the same stores with no hook and its own audit events, to arrange the messages a
// case starts from; `later` acts with other hooks, as the operator after a change of ripple.toml.
const createWorld = (
  tables: HookTable[] = [],
  { answer, ...given }: Partial<MessagingPorts> & { answer?: Answer } = {},
) => {
  const ports = {
    agentRepository: new InMemoryAgentRepository(
      agents.map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
    ),
    messageRepository: new InMemoryMessageRepository() as MessageRepository,
    refusalRepository: new InMemoryRefusalRepository(),
    clock: new FixedClock(now),
    ...given,
  };
  const publish = mock((_: PublishedEvent) => {});
  const auditEvents = { publish, failed: mock() };
  const commandHooks = { run: mock(answer ?? (async () => allows)) };
  const withHooks = (later: HookTable[]) =>
    inMemoryUseCases({
      ...ports,
      auditEvents,
      commandHooks,
      hookSet: hookSetOf([{ name: 'loop-guard', off: true }, ...later]),
    });
  return {
    ...withHooks(tables),
    later: withHooks,
    plain: inMemoryUseCases({ ...ports, hookSet: hookSetOf([]) }),
    ports,
    // Each event published, as its point and the id of its message.
    published: (): unknown[] => publish.mock.calls.map(([{ point, event }]) => [point, event.id]),
    events: () => publish.mock.calls.map(([event]) => event),
  };
};

type World = ReturnType<typeof createWorld>;
type UseCases = World['plain'];

const sendFrom = async (
  useCases: UseCases,
  from: string,
  to: string[],
  { kind = 'note', idempotencyKey }: { kind?: string; idempotencyKey?: string } = {},
): Promise<string[]> =>
  (
    await useCases.sendMessage.execute({
      sender: from,
      token: tokenOf(from),
      to,
      kind,
      body: 'A canary body.',
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    })
  ).map(({ id }) => id);

const replyAs = (
  useCases: UseCases,
  replier: string,
  message: string,
  { kind = 'note', idempotencyKey }: { kind?: string; idempotencyKey?: string } = {},
) =>
  useCases.replyToMessage.execute({
    replier,
    token: tokenOf(replier),
    message,
    kind,
    body: 'A canary reply.',
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  });

const readAs = (useCases: UseCases, reader: string, ids?: string[]) =>
  useCases.readMessages.execute(reader, tokenOf(reader), ids);

const acknowledgeAs = (useCases: UseCases, recipient: string, ids: string[]) =>
  useCases.acknowledgeMessages.execute(recipient, tokenOf(recipient), ids);

const waitAs = (useCases: UseCases, waiter: string, acknowledge = false, abort?: AbortSignal) =>
  useCases.waitForNews.execute(
    { waiter, token: tokenOf(waiter), timeoutSeconds: 0, acknowledge },
    abort ?? new AbortController().signal,
  );

describe('The audit events of a send', () => {
  it('give a sent event, unread, for a message every hook allows', async () => {
    const world = createWorld();

    const [id] = await sendFrom(world, 'lead', ['builder']);

    expect(world.published()).toEqual([['sent', id]]);
    expect(world.events()[0]?.event.state).toBe('unread');
  });

  it('give three sent events, in the order of to, for a send to three', async () => {
    const world = createWorld();

    const ids = await sendFrom(world, 'lead', ['builder', 'reviewer', 'tester']);

    expect(world.published()).toEqual(ids.map((id) => ['sent', id]));
  });

  it("give a held message's sent event, state held, before its held event", async () => {
    const world = createWorld([holdFor('reviewer')]);

    const [first, second, third] = await sendFrom(world, 'lead', ['builder', 'reviewer', 'tester']);

    expect(world.published()).toEqual([
      ['sent', first],
      ['sent', second],
      ['held', second],
      ['sent', third],
    ]);
    expect(world.events()[1]?.event.state).toBe('held');
    expect(world.events()[2]?.event).toMatchObject({ hook: 'review', reason: 'Check it.' });
  });

  it('give one refused event, for the refused message alone, with hook and reason', async () => {
    const world = createWorld([refuseFor('reviewer')]);

    const sent = sendFrom(world, 'lead', ['builder', 'reviewer', 'tester']);

    await expect(sent).rejects.toMatchObject({ code: 'message_refused' });
    expect(world.events()).toEqual([
      {
        point: 'refused',
        event: {
          id: expect.stringMatching(/^msg_/),
          kind: 'note',
          from: 'lead',
          to: 'reviewer',
          conversation: world.events()[0]?.event.id ?? '',
          hook: 'outside',
          reason: 'Not to this agent.',
        },
        hooks: [],
      },
    ]);
  });

  it('give one refused event per refusing chain, in the order of to', async () => {
    const world = createWorld([refuseFor('reviewer'), refuseFor('tester', 'tests')]);

    const sent = sendFrom(world, 'lead', ['builder', 'reviewer', 'tester']);

    await expect(sent).rejects.toMatchObject({ code: 'message_refused' });
    expect(world.events().map(({ point, event }) => [point, event.to, event.hook])).toEqual([
      ['refused', 'reviewer', 'outside'],
      ['refused', 'tester', 'tests'],
    ]);
  });

  it('give a refused event for a send hook that failed closed, naming its failure', async () => {
    const world = createWorld([commandAt('send')], {
      answer: async () => HookReport.notStarted(),
    });

    const sent = sendFrom(world, 'lead', ['builder']);

    await expect(sent).rejects.toMatchObject({ code: 'hook_failed' });
    expect(world.events().map(({ point, event }) => [point, event.hook, event.reason])).toEqual([
      ['refused', 'scan-send', 'The hook scan-send failed: could not start.'],
    ]);
  });

  it('give a refused event the trust mark an earlier deliver hook set', async () => {
    const world = createWorld(
      [
        commandAt('deliver', 'mark'),
        { name: 'late', on: 'deliver', decide: 'refuse', reason: 'No.' },
      ],
      {
        answer: async () =>
          HookReport.ended({
            ending: { status: 0 },
            stdout: new TextEncoder().encode('{"decision":"allow","trust":"untrusted"}'),
            stderr: '',
          }),
      },
    );

    const sent = sendFrom(world, 'lead', ['builder']);

    await expect(sent).rejects.toMatchObject({ code: 'message_refused' });
    expect(world.events().map(({ point, event }) => [point, event.trust, event.hook])).toEqual([
      ['refused', 'untrusted', 'late'],
    ]);
  });

  it('give none for a send refused by a command hook that turned out to be a replay', async () => {
    let world: World | undefined;
    world = createWorld([commandAt('send')], {
      answer: async () => {
        await sendFrom((world as World).plain, 'lead', ['builder'], { idempotencyKey: 'k-1' });
        return HookReport.ended({ ending: { status: 2 }, stdout: new Uint8Array(), stderr: 'No.' });
      },
    });

    const [id] = await sendFrom(world, 'lead', ['builder'], { idempotencyKey: 'k-1' });

    expect(id).toMatch(/^msg_/);
    expect(world.published()).toEqual([]);
  });

  it('give none for a send replayed with its idempotency key', async () => {
    const world = createWorld();
    await sendFrom(world.plain, 'lead', ['builder'], { idempotencyKey: 'k-1' });

    await sendFrom(world, 'lead', ['builder'], { idempotencyKey: 'k-1' });

    expect(world.published()).toEqual([]);
  });

  it('give its sent events once, after the second run commits, on the two-run path', async () => {
    const world = createWorld([commandAt('deliver')]);

    const ids = await sendFrom(world, 'lead', ['builder', 'reviewer']);

    expect(world.published()).toEqual(ids.map((id) => ['sent', id]));
  });
});

describe('The audit events of a reply', () => {
  it.each([
    ['unread', async (_: World, __: string) => {}],
    ['read', async (world: World, id: string) => void (await readAs(world.plain, 'builder', [id]))],
  ])(
    'give the reply its sent event and the original, %s, its acknowledged event',
    async (_, arrange) => {
      const world = createWorld();
      const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);
      await arrange(world, original);

      const reply = await replyAs(world, 'builder', original);

      expect(world.published()).toEqual([
        ['sent', reply.id],
        ['acknowledged', original],
      ]);
    },
  );

  it('give only the sent event when the original is already acknowledged', async () => {
    const world = createWorld();
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    await acknowledgeAs(world.plain, 'builder', [original]);

    const reply = await replyAs(world, 'builder', original);

    expect(world.published()).toEqual([['sent', reply.id]]);
  });

  it("give only the sent event for a reply by the original's sender", async () => {
    const world = createWorld();
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);

    const reply = await replyAs(world, 'lead', original);

    expect(world.published()).toEqual([['sent', reply.id]]);
  });

  it('give only the refused event for a refused reply, which acknowledges nothing', async () => {
    const world = createWorld([refuseFor('lead')]);
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);

    const replied = replyAs(world, 'builder', original);

    await expect(replied).rejects.toMatchObject({ code: 'message_refused' });
    expect(world.events().map(({ point, event }) => [point, event.reply_to])).toEqual([
      ['refused', original],
    ]);
  });

  it('give a held reply sent and held, then the original acknowledged', async () => {
    const world = createWorld([holdFor('lead')]);
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);

    const reply = await replyAs(world, 'builder', original);

    expect(world.published()).toEqual([
      ['sent', reply.id],
      ['held', reply.id],
      ['acknowledged', original],
    ]);
  });

  it('give none for a reply replayed', async () => {
    const world = createWorld();
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    await replyAs(world.plain, 'builder', original, { idempotencyKey: 'k-1' });

    await replyAs(world, 'builder', original, { idempotencyKey: 'k-1' });

    expect(world.published()).toEqual([]);
  });
});

describe('The audit events of a read', () => {
  it('give one read event per message the oldest-unread read takes', async () => {
    const world = createWorld();
    const [first] = await sendFrom(world.plain, 'lead', ['builder']);
    const [second] = await sendFrom(world.plain, 'reviewer', ['builder']);

    await readAs(world, 'builder');

    expect(world.published()).toEqual([
      ['read', first],
      ['read', second],
    ]);
  });

  it('give none for named messages already read or acknowledged', async () => {
    const world = createWorld();
    const [read = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    const [acknowledged = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    await readAs(world.plain, 'builder', [read]);
    await acknowledgeAs(world.plain, 'builder', [acknowledged]);

    await readAs(world, 'builder', [read, acknowledged]);

    expect(world.published()).toEqual([]);
  });

  it('give none for a named message the reader sent', async () => {
    const world = createWorld();
    const [sent = ''] = await sendFrom(world.plain, 'builder', ['lead']);

    await readAs(world, 'builder', [sent]);

    expect(world.published()).toEqual([]);
  });

  it('give one read event, for the unread one of two named messages', async () => {
    const world = createWorld();
    const [read = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    const [unread = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    await readAs(world.plain, 'builder', [read]);

    await readAs(world, 'builder', [read, unread]);

    expect(world.published()).toEqual([['read', unread]]);
  });
});

describe('The audit events of a wait', () => {
  it('give a read event for each message it takes', async () => {
    const world = createWorld();
    const [note] = await sendFrom(world.plain, 'lead', ['builder']);
    const [question] = await sendFrom(world.plain, 'lead', ['builder'], { kind: 'question' });

    await waitAs(world, 'builder');

    expect(world.published()).toEqual([
      ['read', note],
      ['read', question],
    ]);
  });

  it('give an acknowledging take a note acknowledged alone, an answer too, a question and a result read', async () => {
    const world = createWorld();
    const [question = ''] = await sendFrom(world.plain, 'builder', ['lead'], { kind: 'question' });
    const [note] = await sendFrom(world.plain, 'lead', ['builder']);
    const answer = await replyAs(world.plain, 'lead', question, { kind: 'answer' });
    const [asked] = await sendFrom(world.plain, 'lead', ['builder'], { kind: 'question' });
    const [result] = await sendFrom(world.plain, 'lead', ['builder'], { kind: 'result' });

    await waitAs(world, 'builder', true);

    expect(world.published()).toEqual([
      ['read', asked],
      ['read', result],
      ['acknowledged', note],
      ['acknowledged', answer.id],
    ]);
  });

  it('give none when only an abandonment and a hold are told', async () => {
    const world = createWorld([holdFor('reviewer')]);
    const [question = ''] = await sendFrom(world.plain, 'builder', ['lead'], { kind: 'question' });
    await readAs(world.plain, 'lead', [question]);
    await world.plain.withdrawQuestion.execute('builder', tokenOf('builder'), question);
    await sendFrom(world, 'lead', ['reviewer']);
    const before = world.published().length;

    await waitAs(world, 'lead');

    expect(world.published()).toHaveLength(before);
  });

  it('give none when its client aborted before its take', async () => {
    const world = createWorld();
    await sendFrom(world.plain, 'lead', ['builder']);
    const abort = new AbortController();
    abort.abort();

    await waitAs(world, 'builder', false, abort.signal);

    expect(world.published()).toEqual([]);
  });
});

describe('The audit events of an acknowledgement', () => {
  it.each([
    ['unread', async (_: World, __: string) => {}],
    ['read', async (world: World, id: string) => void (await readAs(world.plain, 'builder', [id]))],
  ])('give an acknowledged event alone for a message %s', async (_, arrange) => {
    const world = createWorld();
    const [id = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    await arrange(world, id);

    await acknowledgeAs(world, 'builder', [id]);

    expect(world.published()).toEqual([['acknowledged', id]]);
  });

  it('give none for a message already acknowledged', async () => {
    const world = createWorld();
    const [id = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    await acknowledgeAs(world.plain, 'builder', [id]);

    await acknowledgeAs(world, 'builder', [id]);

    expect(world.published()).toEqual([]);
  });
});

describe('The audit events of the operator deciding a hold', () => {
  const heldIn = async (world: World) => {
    const [id = ''] = await sendFrom(world, 'lead', ['reviewer']);
    return id;
  };

  it('give a released event, unread, when every remaining hook passes', async () => {
    const world = createWorld([holdFor('reviewer')]);
    const id = await heldIn(world);

    await world.later([holdFor('reviewer')]).releaseHeldMessage.execute(id);

    expect(world.published().slice(2)).toEqual([['released', id]]);
    expect(world.events()[2]?.event.state).toBe('unread');
  });

  it('give a held event, with the new hook and reason, when a remaining hook holds', async () => {
    const world = createWorld([holdFor('reviewer')]);
    const id = await heldIn(world);

    await world
      .later([holdFor('reviewer'), holdFor('reviewer', 'second-look', 'Look again.')])
      .releaseHeldMessage.execute(id);

    expect(world.published().slice(2)).toEqual([['held', id]]);
    expect(world.events()[2]?.event).toMatchObject({ hook: 'second-look', reason: 'Look again.' });
  });

  it('give a rejected event when a remaining hook refuses', async () => {
    const world = createWorld([holdFor('reviewer')]);
    const id = await heldIn(world);

    await world
      .later([
        holdFor('reviewer'),
        { name: 'late', on: 'deliver', decide: 'refuse', reason: 'No.' },
      ])
      .releaseHeldMessage.execute(id);

    expect(world.published().slice(2)).toEqual([['rejected', id]]);
  });

  it('give none for a release that finds a competing decision', async () => {
    let world: World | undefined;
    world = createWorld([holdFor('reviewer')], {
      answer: async () => {
        // A competing release holds it again while this release's command hook runs.
        await (world as World)
          .later([holdFor('reviewer'), holdFor('reviewer', 'other', 'Other.')])
          .releaseHeldMessage.execute(held);
        return allows;
      },
    });
    const held = await heldIn(world);
    const releasing = world.later([holdFor('reviewer'), commandAt('deliver')]);
    const before = world.published().length;

    await releasing.releaseHeldMessage.execute(held);

    expect(world.published().slice(before)).toEqual([['held', held]]);
  });

  it('give a rejected event for a reject', async () => {
    const world = createWorld([holdFor('reviewer')]);
    const id = await heldIn(world);

    await world.rejectHeldMessage.execute(id);

    expect(world.published().slice(2)).toEqual([['rejected', id]]);
  });
});

describe('The audit events of removing an agent', () => {
  it('give a rejected event for each message held for it, none for an abandoned question', async () => {
    const world = createWorld([holdFor('reviewer')]);
    const [first] = await sendFrom(world, 'lead', ['reviewer']);
    const [second] = await sendFrom(world, 'builder', ['reviewer']);
    await sendFrom(world.plain, 'reviewer', ['lead'], { kind: 'question' });
    const before = world.published().length;

    await world.removeAgent.execute('reviewer');

    expect(world.published().slice(before)).toEqual([
      ['rejected', first],
      ['rejected', second],
    ]);
  });

  it('give none for an agent already removed', async () => {
    const world = createWorld([holdFor('reviewer')]);
    await world.plain.removeAgent.execute('reviewer');

    await world.removeAgent.execute('reviewer');

    expect(world.published()).toEqual([]);
  });
});

describe('The calls that change no message state', () => {
  it('give none for a withdrawn question or a rotated token', async () => {
    const world = createWorld();
    const [question = ''] = await sendFrom(world.plain, 'lead', ['builder'], { kind: 'question' });

    await world.withdrawQuestion.execute('lead', tokenOf('lead'), question);
    await world.rotateAgentToken.execute('builder');

    expect(world.published()).toEqual([]);
  });
});

describe('A commit that fails', () => {
  const failingWorld = (tables: HookTable[] = []) => {
    const messageRepository = new FakeFailingMessageRepository();
    return { messageRepository, world: createWorld(tables, { messageRepository }) };
  };

  it('publishes nothing for a send on the two-run path', async () => {
    const { messageRepository, world } = failingWorld([commandAt('deliver')]);
    messageRepository.failSave(1, new Error('The disk is full.'));

    await expect(sendFrom(world, 'lead', ['builder'])).rejects.toThrow('The disk is full.');

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a read', async () => {
    const { messageRepository, world } = failingWorld();
    await sendFrom(world.plain, 'lead', ['builder']);
    messageRepository.failSave(1, new Error('The disk is full.'));

    await expect(readAs(world, 'builder')).rejects.toThrow('The disk is full.');

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for an acknowledgement', async () => {
    const { messageRepository, world } = failingWorld();
    const [id = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    messageRepository.failSave(1, new Error('The disk is full.'));

    await expect(acknowledgeAs(world, 'builder', [id])).rejects.toThrow('The disk is full.');

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a release', async () => {
    const { messageRepository, world } = failingWorld([holdFor('reviewer')]);
    const [id = ''] = await sendFrom(world, 'lead', ['reviewer']);
    messageRepository.failSave(1, new Error('The disk is full.'));

    await expect(world.later([]).releaseHeldMessage.execute(id)).rejects.toThrow(
      'The disk is full.',
    );

    expect(world.published()).toHaveLength(2);
  });
});

describe('A commit that fails once its work is done', () => {
  const failure = new Error('The commit failed.');
  const failingWorld = (tables: HookTable[] = []) => {
    const transaction = new FakeFailingCommitTransaction();
    return { transaction, world: createWorld(tables, { transaction }) };
  };

  it('publishes nothing for a send', async () => {
    const { transaction, world } = failingWorld([holdFor('reviewer')]);
    transaction.failCommit(1, failure);

    await expect(sendFrom(world, 'lead', ['builder', 'reviewer'])).rejects.toThrow(failure);

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a send whose second run fails, on the two-run path', async () => {
    const { transaction, world } = failingWorld([commandAt('deliver')]);
    transaction.failCommit(2, failure);

    await expect(sendFrom(world, 'lead', ['builder'])).rejects.toThrow(failure);

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a refused send whose refusal records fail to commit', async () => {
    const { transaction, world } = failingWorld([refuseFor('builder')]);
    transaction.failCommit(1, failure);

    await expect(sendFrom(world, 'lead', ['builder'])).rejects.toThrow(failure);

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a reply', async () => {
    const { transaction, world } = failingWorld();
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    transaction.failCommit(1, failure);

    await expect(replyAs(world, 'builder', original)).rejects.toThrow(failure);

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a read', async () => {
    const { transaction, world } = failingWorld();
    await sendFrom(world.plain, 'lead', ['builder']);
    transaction.failCommit(1, failure);

    await expect(readAs(world, 'builder')).rejects.toThrow(failure);

    expect(world.published()).toEqual([]);
  });

  it.each([false, true])(
    'publishes nothing for a wait (acknowledging: %p)',
    async (acknowledge) => {
      const { transaction, world } = failingWorld();
      await sendFrom(world.plain, 'lead', ['builder']);
      transaction.failCommit(1, failure);

      await expect(waitAs(world, 'builder', acknowledge)).rejects.toThrow(failure);

      expect(world.published()).toEqual([]);
    },
  );

  it('publishes nothing for an acknowledgement', async () => {
    const { transaction, world } = failingWorld();
    const [id = ''] = await sendFrom(world.plain, 'lead', ['builder']);
    transaction.failCommit(1, failure);

    await expect(acknowledgeAs(world, 'builder', [id])).rejects.toThrow(failure);

    expect(world.published()).toEqual([]);
  });

  it.each([
    ['a release', (world: World, id: string) => world.later([]).releaseHeldMessage.execute(id)],
    ['a reject', (world: World, id: string) => world.rejectHeldMessage.execute(id)],
    ['a removal', (world: World) => world.removeAgent.execute('reviewer')],
  ])('publishes nothing for %s', async (_, decide) => {
    const { transaction, world } = failingWorld([holdFor('reviewer')]);
    const [id = ''] = await sendFrom(world, 'lead', ['reviewer']);
    transaction.failCommit(1, failure);

    await expect(decide(world, id)).rejects.toThrow(failure);

    expect(world.published()).toHaveLength(2);
  });
});

describe('A refusal whose records fail to save', () => {
  const failingWorld = (tables: HookTable[]) => {
    const refusalRepository = new FakeFailingRefusalRepository(new InMemoryRefusalRepository());
    refusalRepository.failSave(1, new Error('The disk is full.'));
    return createWorld(tables, { refusalRepository });
  };

  it('publishes nothing for a refused send', async () => {
    const world = failingWorld([refuseFor('builder')]);

    await expect(sendFrom(world, 'lead', ['builder'])).rejects.toThrow('The disk is full.');

    expect(world.published()).toEqual([]);
  });

  it('publishes nothing for a refused reply', async () => {
    const world = failingWorld([refuseFor('lead')]);
    const [original = ''] = await sendFrom(world.plain, 'lead', ['builder']);

    await expect(replyAs(world, 'builder', original)).rejects.toThrow('The disk is full.');

    expect(world.published()).toEqual([]);
  });
});
