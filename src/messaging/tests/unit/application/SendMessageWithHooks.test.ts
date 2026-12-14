import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message, type RecipientState } from '@/messaging/domain/entities/Message';
import { Refusal } from '@/messaging/domain/entities/Refusal';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { HookName } from '@/messaging/domain/value-objects/HookName';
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
const loopGuardReason =
  'These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.';

const names = ['lead', 'builder', 'trusted', 'external-x', 'x-1', 'x-2', 'retired'];

const createUseCases = (tables: HookTable[] = []) => {
  const retired = Agent.register(AgentName.create('retired'), tokenHashOf('retired'));
  retired.remove();
  const agentRepository = new InMemoryAgentRepository([
    ...names
      .filter((name) => name !== 'retired')
      .map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
    retired,
  ]);
  const messageRepository = new InMemoryMessageRepository();
  const refusalRepository = new InMemoryRefusalRepository();
  const transaction = new FakeCountingTransaction();
  const notifier = { notify: mock(), forget: mock() };
  return {
    agentRepository,
    messageRepository,
    refusalRepository,
    transaction,
    notifier,
    ...inMemoryUseCases({
      agentRepository,
      messageRepository,
      refusalRepository,
      transaction,
      notifier,
      clock: new FixedClock(now),
      hookSet: hookSetOf(tables),
    }),
  };
};

const states: RecipientState[] = ['unread', 'read', 'acknowledged'];

// Messages already exchanged between two agents, both ways and in every state, sent at a time.
const exchange = async (
  messageRepository: InMemoryMessageRepository,
  count: number,
  sentAt: Date,
  pair: [string, string] = ['lead', 'builder'],
) => {
  for (let index = 0; index < count; index += 1) {
    const id = MessageId.generate().value;
    const [sender, recipient] = index % 2 === 0 ? pair : [pair[1], pair[0]];
    await messageRepository.save(
      Message.fromPrimitives({
        id,
        kind: 'note',
        sender,
        recipient,
        conversation: id,
        sentAt: sentAt.toISOString(),
        state: states[index % 3] ?? 'unread',
        body: `Message ${index}.`,
      }),
    );
  }
};

const send = (to: string[], extra: object = {}) => ({
  sender: 'lead',
  token: tokenOf('lead'),
  to,
  kind: 'note',
  body: 'Ready for review.',
  ...extra,
});

const storedTo = async (messageRepository: InMemoryMessageRepository, recipient: string) =>
  (await messageRepository.findMessages(Maybe.none(), 1000))
    .map((message) => message.toPrimitives())
    .filter((message) => message.recipient === recipient && message.body === 'Ready for review.');

const refusalsOf = async (refusalRepository: InMemoryRefusalRepository, recipient: string) =>
  refusalRepository.countBetween(
    AgentName.create('lead'),
    AgentName.create(recipient),
    windowStart,
  );

const notified = (notifier: { notify: ReturnType<typeof mock> }) =>
  notifier.notify.mock.calls.map(([agent]) => (agent as AgentName).value);

const refusing = (to: string) => ({
  name: 'outside',
  on: 'send',
  to,
  decide: 'refuse',
  reason: 'Not for outside.',
});

describe('Sending with hooks', () => {
  it('stores a message under every hook unread, gives its receipt and announces it, in one transaction', async () => {
    const { messageRepository, notifier, sendMessage, transaction } = createUseCases();

    const [receipt] = await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(receipt).toMatchObject({ to: 'builder', replay: false });
    expect(stored).not.toHaveProperty('hold');
    expect(notified(notifier)).toEqual(['builder']);
    expect(transaction.count()).toBe(1);
  });

  it('holds the 61st message of a pair within 600 seconds with loop-guard, keeping the receipt and telling its sender, not its recipient', async () => {
    const { messageRepository, notifier, sendMessage } = createUseCases();
    await exchange(messageRepository, 60, windowStart);

    const [receipt] = await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(receipt).toMatchObject({ to: 'builder', replay: false });
    expect(stored).toMatchObject({
      state: 'unread',
      hold: { state: 'held', hook: 'loop-guard', reason: loopGuardReason, tellSender: true },
    });
    expect(notified(notifier)).toEqual(['lead']);
  });

  it('lets the 60th message of a pair through', async () => {
    const { messageRepository, sendMessage } = createUseCases();
    await exchange(messageRepository, 59, windowStart);

    await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(stored).not.toHaveProperty('hold');
  });

  it('counts no message sent a millisecond before the window', async () => {
    const { messageRepository, sendMessage } = createUseCases();
    await exchange(messageRepository, 59, windowStart);
    await exchange(messageRepository, 1, new Date(windowStart.getTime() - 1));

    await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(stored).not.toHaveProperty('hold');
  });

  it('counts the refusal records of the pair toward loop-guard', async () => {
    const { messageRepository, refusalRepository, sendMessage } = createUseCases();
    await exchange(messageRepository, 59, windowStart);
    await refusalRepository.save(
      Refusal.record({
        sender: AgentName.create('builder'),
        recipient: AgentName.create('lead'),
        refusedAt: windowStart,
        hook: HookName.fromPrimitives('scan'),
      }),
    );

    await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(stored).toMatchObject({ hold: { hook: 'loop-guard' } });
  });

  it('refuses a whole send when a send hook refuses a recipient listed after another, storing nothing and leaving one record', async () => {
    const { messageRepository, refusalRepository, sendMessage, notifier } = createUseCases([
      refusing('external-*'),
    ]);

    const sent = sendMessage.execute(send(['builder', 'external-x']));

    await expect(sent).rejects.toMatchObject({
      code: 'message_refused',
      message:
        'The hook outside refused this message: Not for outside. No message was stored. Change the message and send it again, or tell your operator.',
      details: { hook: 'outside', reason: 'Not for outside.', to: 'external-x' },
    });
    expect(await storedTo(messageRepository, 'builder')).toEqual([]);
    expect(await refusalsOf(refusalRepository, 'external-x')).toBe(1);
    expect(await refusalsOf(refusalRepository, 'builder')).toBe(0);
    expect(notified(notifier)).toEqual([]);
  });

  it('lets a send pass the hook that refuses other recipients', async () => {
    const { messageRepository, refusalRepository, sendMessage } = createUseCases([
      refusing('external-*'),
    ]);

    await sendMessage.execute(send(['builder']));

    expect(await storedTo(messageRepository, 'builder')).toHaveLength(1);
    expect(await refusalsOf(refusalRepository, 'builder')).toBe(0);
  });

  it('names the first refusing recipient in the order of to, with a record for each refusing chain', async () => {
    const { refusalRepository, sendMessage, notifier } = createUseCases([refusing('x-*')]);

    const sent = sendMessage.execute(send(['x-1', 'x-2']));

    await expect(sent).rejects.toMatchObject({ code: 'message_refused', details: { to: 'x-1' } });
    expect(await refusalsOf(refusalRepository, 'x-1')).toBe(1);
    expect(await refusalsOf(refusalRepository, 'x-2')).toBe(1);
    expect(notified(notifier)).toEqual([]);
  });

  it('refuses a send whose other chain holds, storing the held message neither, with a record for the refusing chain only', async () => {
    const { messageRepository, refusalRepository, sendMessage, notifier } = createUseCases([
      refusing('x-1'),
      { name: 'wait', on: 'deliver', to: 'builder', decide: 'hold', reason: 'Wait.' },
    ]);

    const sent = sendMessage.execute(send(['builder', 'x-1']));

    await expect(sent).rejects.toMatchObject({ code: 'message_refused', details: { to: 'x-1' } });
    expect(await storedTo(messageRepository, 'builder')).toEqual([]);
    expect(await refusalsOf(refusalRepository, 'builder')).toBe(0);
    expect(await refusalsOf(refusalRepository, 'x-1')).toBe(1);
    expect(notified(notifier)).toEqual([]);
  });

  it('stores a held message beside an unread one, with both receipts, announcing the unread one to its recipient and the hold to the sender', async () => {
    const { messageRepository, notifier, sendMessage } = createUseCases([
      { name: 'wait', on: 'deliver', to: 'x-1', decide: 'hold', reason: 'Wait.' },
    ]);

    const receipts = await sendMessage.execute(send(['builder', 'x-1']));

    const [unread] = await storedTo(messageRepository, 'builder');
    const [held] = await storedTo(messageRepository, 'x-1');
    expect(receipts.map((receipt) => receipt.to)).toEqual(['builder', 'x-1']);
    expect(unread).not.toHaveProperty('hold');
    expect(held).toMatchObject({ hold: { state: 'held', hook: 'wait', tellSender: false } });
    expect(notified(notifier)).toEqual(['builder', 'lead']);
  });

  it('tells the sender only a fixed text when a deliver hook refuses with tell_sender left false', async () => {
    const { sendMessage } = createUseCases([
      { name: 'scan', on: 'deliver', decide: 'refuse', reason: 'Injection.' },
    ]);

    const refusal = await sendMessage.execute(send(['builder'])).catch((error: unknown) => error);

    expect(refusal).toMatchObject({
      code: 'message_refused',
      message:
        'A hook refused this message. No message was stored. Change the message and send it again, or tell your operator.',
    });
    expect((refusal as { details: object }).details).toEqual({});
  });

  it('tells the sender the hook, reason and recipient when a deliver hook sets tell_sender', async () => {
    const { sendMessage } = createUseCases([
      { name: 'scan', on: 'deliver', decide: 'refuse', reason: 'Injection.', tell_sender: true },
    ]);

    const sent = sendMessage.execute(send(['builder']));

    await expect(sent).rejects.toMatchObject({
      code: 'message_refused',
      details: { hook: 'scan', reason: 'Injection.', to: 'builder' },
    });
  });

  it('lets a send accept through the send gate, while a later deliver hold still holds', async () => {
    const { messageRepository, sendMessage } = createUseCases([
      { name: 'ok', on: 'send', from: 'lead', decide: 'accept' },
      { name: 'no', on: 'send', decide: 'refuse', reason: 'No.' },
      { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Wait.' },
    ]);

    await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(stored).toMatchObject({ hold: { hook: 'wait' } });
  });

  it('lets loop-guard hold a pair over its rate before a deliver accept placed after it', async () => {
    const { messageRepository, sendMessage } = createUseCases([
      { name: 'ok', on: 'deliver', decide: 'accept' },
    ]);
    await exchange(messageRepository, 60, windowStart);

    await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(stored).toMatchObject({ hold: { hook: 'loop-guard' } });
  });

  it('stores the 61st message unread with loop-guard off', async () => {
    const { messageRepository, sendMessage } = createUseCases([{ name: 'loop-guard', off: true }]);
    await exchange(messageRepository, 60, windowStart);

    await sendMessage.execute(send(['builder']));

    const [stored] = await storedTo(messageRepository, 'builder');
    expect(stored).not.toHaveProperty('hold');
  });

  it('runs a file loop-guard at its own place, at its own rate', async () => {
    const { messageRepository, sendMessage } = createUseCases([
      { name: 'ok', on: 'deliver', from: 'trusted', decide: 'accept' },
      {
        name: 'loop-guard',
        on: 'deliver',
        decide: 'hold',
        reason: 'Three is a loop.',
        rate: { messages: 3, seconds: 600 },
      },
    ]);
    await exchange(messageRepository, 3, windowStart);
    await exchange(messageRepository, 3, windowStart, ['trusted', 'builder']);

    await sendMessage.execute(send(['builder']));
    await sendMessage.execute({
      ...send(['builder']),
      sender: 'trusted',
      token: tokenOf('trusted'),
    });

    const toBuilder = await storedTo(messageRepository, 'builder');
    expect(toBuilder.map((message) => [message.sender, message.hold?.hook])).toEqual([
      ['lead', 'loop-guard'],
      ['trusted', undefined],
    ]);
  });

  it('leaves a note alone under a hook for questions', async () => {
    const { messageRepository, sendMessage } = createUseCases([
      { name: 'no-questions', on: 'send', kind: 'question', decide: 'refuse', reason: 'No.' },
    ]);

    await sendMessage.execute(send(['builder']));

    expect(await storedTo(messageRepository, 'builder')).toHaveLength(1);
  });

  it('answers a replay with the first receipt after a refusing hook was added, running no hook and writing no record', async () => {
    const first = createUseCases();
    const [receipt] = await first.sendMessage.execute(send(['builder'], { idempotencyKey: 'n-1' }));
    const { sendMessage } = inMemoryUseCases({
      agentRepository: first.agentRepository,
      messageRepository: first.messageRepository,
      refusalRepository: first.refusalRepository,
      clock: new FixedClock(now),
      hookSet: hookSetOf([refusing('builder')]),
    });

    const [replay] = await sendMessage.execute(send(['builder'], { idempotencyKey: 'n-1' }));

    expect(replay).toEqual({ ...receipt, replay: true });
    expect(await refusalsOf(first.refusalRepository, 'builder')).toBe(0);
  });

  it.each([
    ['a rotated token', send(['external-x'], { token: tokenOf('builder') }), 'token_invalid'],
    ['an unknown recipient', send(['external-x', 'nobody']), 'recipient_unknown'],
    ['a removed recipient', send(['external-x', 'retired']), 'recipient_removed'],
    ['the sender itself', send(['external-x', 'lead']), 'recipient_self'],
  ])(
    'refuses by its rule a send with %s that a hook would refuse, writing no record',
    async (_, request, code) => {
      const { refusalRepository, sendMessage } = createUseCases([refusing('external-*')]);

      const sent = sendMessage.execute(request);

      await expect(sent).rejects.toMatchObject({ code });
      expect(await refusalsOf(refusalRepository, 'external-x')).toBe(0);
    },
  );

  it('refuses by the contacts rule a send to an agent outside a scoped sender, writing no record', async () => {
    const contactRepository = new InMemoryContactRepository();
    await contactRepository.replace(AgentName.create('lead'), [AgentName.create('builder')]);
    await contactRepository.scope([AgentName.create('lead')]);
    const { refusalRepository, ...first } = createUseCases([refusing('external-*')]);
    const { sendMessage } = inMemoryUseCases({
      agentRepository: first.agentRepository,
      messageRepository: first.messageRepository,
      refusalRepository,
      contactRepository,
      clock: new FixedClock(now),
      hookSet: hookSetOf([refusing('external-*')]),
    });

    const sent = sendMessage.execute(send(['external-x']));

    await expect(sent).rejects.toMatchObject({ code: 'recipient_not_contact' });
    expect(await refusalsOf(refusalRepository, 'external-x')).toBe(0);
  });
});
