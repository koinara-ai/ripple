import { describe, expect, it, mock } from 'bun:test';
import { AuditService } from '@/messaging/application/AuditService';
import type { CommittedChanges } from '@/messaging/application/CommittedChanges';
import type { AuditEvents, PublishedEvent } from '@/messaging/application/ports/AuditEvents';
import { Message, type MessagePrimitives } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import type { AuditPoint } from '@/messaging/domain/value-objects/Hook';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { Maybe } from '@/shared/domain/Maybe';

const sentAt = '2026-12-13T10:00:00.000Z';

const stored = (extra: Partial<MessagePrimitives> = {}): Message =>
  Message.fromPrimitives({
    id: 'msg_aaaaaaaaaaaaaaaaaaaa',
    kind: 'note',
    sender: 'lead',
    recipient: 'builder',
    conversation: 'msg_aaaaaaaaaaaaaaaaaaaa',
    sentAt,
    state: 'unread',
    body: 'A canary body.',
    ...extra,
  });

const held = (extra: Partial<MessagePrimitives> = {}): Message =>
  stored({
    hold: { state: 'held', hook: 'review', reason: 'Check it.', tellSender: true, hooksRun: [] },
    ...extra,
  });

const replyAndTrust = {
  id: 'msg_bbbbbbbbbbbbbbbbbbbb',
  replyTo: 'msg_aaaaaaaaaaaaaaaaaaaa',
  trust: 'untrusted' as const,
};

const audited = (tables: HookTable[] = []) => {
  const publish = mock((_: PublishedEvent) => {});
  const auditEvents: AuditEvents = { failed: mock(), publish };
  const service = new AuditService(
    hookSetOf([{ name: 'loop-guard', off: true }, ...tables]),
    auditEvents,
  );
  const published = () => publish.mock.calls.map(([event]) => event);
  return { service, publish, published };
};

const audit = (name: string, on: HookTable['on'], extra: Partial<HookTable> = {}): HookTable => ({
  name,
  on,
  run: ['/bin/log', name],
  ...extra,
});

describe('The audit events of a commit', () => {
  it.each([
    ['sent', { sent: [stored()] }],
    ['released', { released: [stored()] }],
    ['read', { read: [stored({ state: 'read' })] }],
    ['acknowledged', { acknowledged: [stored({ state: 'acknowledged' })] }],
  ] as [AuditPoint, CommittedChanges][])(
    'gives a %s event with exactly the fields of a stored message',
    (point, changes) => {
      const { service, published } = audited();

      service.afterCommit(changes);

      const [only] = published();
      expect(published()).toHaveLength(1);
      expect(only?.point).toBe(point);
      expect(only?.event).toEqual({
        id: 'msg_aaaaaaaaaaaaaaaaaaaa',
        kind: 'note',
        from: 'lead',
        to: 'builder',
        conversation: 'msg_aaaaaaaaaaaaaaaaaaaa',
        sent_at: sentAt,
        state: point === 'read' || point === 'acknowledged' ? point : 'unread',
      });
    },
  );

  it('adds reply_to and trust when the message has them', () => {
    const { service, published } = audited();

    service.afterCommit({ sent: [stored(replyAndTrust)] });

    expect(published()[0]?.event).toEqual({
      id: 'msg_bbbbbbbbbbbbbbbbbbbb',
      kind: 'note',
      from: 'lead',
      to: 'builder',
      conversation: 'msg_aaaaaaaaaaaaaaaaaaaa',
      reply_to: 'msg_aaaaaaaaaaaaaaaaaaaa',
      trust: 'untrusted',
      sent_at: sentAt,
      state: 'unread',
    });
  });

  it('gives a held message its sent event, state held, then its held event with hook and reason', () => {
    const { service, published } = audited();

    service.afterCommit({ sent: [stored({ id: 'msg_cccccccccccccccccccc' }), held(), stored()] });

    expect(published().map(({ point }) => point)).toEqual(['sent', 'sent', 'held', 'sent']);
    expect(published()[1]?.event.state).toBe('held');
    expect(published()[2]?.event).toEqual({
      id: 'msg_aaaaaaaaaaaaaaaaaaaa',
      kind: 'note',
      from: 'lead',
      to: 'builder',
      conversation: 'msg_aaaaaaaaaaaaaaaaaaaa',
      sent_at: sentAt,
      state: 'held',
      hook: 'review',
      reason: 'Check it.',
    });
  });

  it('gives a message held again a held event, and a rejected one a rejected event', () => {
    const { service, published } = audited();
    const rejected = held({ id: 'msg_dddddddddddddddddddd' });
    rejected.reject([]);

    service.afterCommit({ heldOrRejected: [held(), rejected] });

    expect(published().map(({ point, event }) => [point, event.state])).toEqual([
      ['held', 'held'],
      ['rejected', 'rejected'],
    ]);
    expect(published()[1]?.event).toEqual({
      id: 'msg_dddddddddddddddddddd',
      kind: 'note',
      from: 'lead',
      to: 'builder',
      conversation: 'msg_aaaaaaaaaaaaaaaaaaaa',
      sent_at: sentAt,
      state: 'rejected',
    });
  });

  it('gives a refused message hook and reason, its drawn id, and no state or sent_at', () => {
    const { service, published } = audited();
    const id = MessageId.generate();

    service.afterCommit({
      refused: [
        {
          message: {
            id,
            kind: Kind.create('question'),
            from: AgentName.create('lead'),
            to: AgentName.create('builder'),
            conversation: id,
            replyTo: Maybe.none(),
            trust: Maybe.some('untrusted'),
            body: Body.create('A canary body.'),
          },
          hook: HookName.parse('secrets').getOrThrow(),
          reason: Reason.parse('It holds a token.').getOrThrow(),
        },
      ],
    });

    expect(published()).toEqual([
      {
        point: 'refused',
        event: {
          id: id.value,
          kind: 'question',
          from: 'lead',
          to: 'builder',
          conversation: id.value,
          trust: 'untrusted',
          hook: 'secrets',
          reason: 'It holds a token.',
        },
        hooks: [],
      },
    ]);
  });

  it('gives the events in the order sent, released, held or rejected, read, acknowledged', () => {
    const { service, published } = audited();

    service.afterCommit({
      acknowledged: [stored({ state: 'acknowledged' })],
      read: [stored({ state: 'read' })],
      released: [stored()],
      sent: [stored()],
    });

    expect(published().map(({ point }) => point)).toEqual([
      'sent',
      'released',
      'read',
      'acknowledged',
    ]);
  });

  it('gives no event for a commit that changed nothing', () => {
    const { service, publish } = audited();

    service.afterCommit({});

    expect(publish).not.toHaveBeenCalled();
  });
});

describe('The audit hooks an event goes to', () => {
  it('are the hooks of its point whose from, to and kind match, in file order', () => {
    const { service, published } = audited([
      audit('second', 'sent', { from: 'lead' }),
      audit('other-sender', 'sent', { from: 'reviewer' }),
      audit('other-recipient', 'sent', { to: 'reviewer' }),
      audit('other-kind', 'sent', { kind: 'question' }),
      audit('third', 'sent', { to: 'build*', kind: 'note' }),
    ]);

    service.afterCommit({ sent: [stored()] });

    expect(published()[0]?.hooks).toEqual([
      { name: HookName.parse('second').getOrThrow(), run: ['/bin/log', 'second'], timeoutMs: 5000 },
      { name: HookName.parse('third').getOrThrow(), run: ['/bin/log', 'third'], timeoutMs: 5000 },
    ]);
  });

  it('leave out a gate hook and an audit hook of another point, whose filters match', () => {
    const { service, published } = audited([
      { name: 'scan', on: 'deliver', run: ['/bin/scan'] },
      audit('reads', 'read'),
    ]);

    service.afterCommit({ sent: [stored()] });

    expect(published()[0]?.hooks).toEqual([]);
  });

  it('are matched for a refused message by its own sender, recipient and kind', () => {
    const { service, published } = audited([
      audit('refusals', 'refused', { to: 'builder' }),
      audit('elsewhere', 'refused', { to: 'reviewer' }),
    ]);
    const id = MessageId.generate();

    service.afterCommit({
      refused: [
        {
          message: { ...stored().atTheGates(), id, conversation: id },
          hook: HookName.parse('secrets').getOrThrow(),
          reason: Reason.parse('It holds a token.').getOrThrow(),
        },
      ],
    });

    expect(published()[0]?.hooks.map(({ name }) => name.value)).toEqual(['refusals']);
  });

  it('never fail the commit when the port throws, and the next event is still published', () => {
    const publish = mock((_: PublishedEvent) => {
      throw new Error('The adapter broke.');
    });
    const service = new AuditService(hookSetOf([]), { failed: mock(), publish });

    service.afterCommit({ sent: [stored(), stored({ id: 'msg_cccccccccccccccccccc' })] });

    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('never fail the commit when building an event throws, and the next message is still published', () => {
    const { service, published } = audited();
    // A sent time no event can name: its ISO form throws.
    const unnamable = stored({ id: 'msg_cccccccccccccccccccc', sentAt: 'not a time' });

    const publish = () => service.afterCommit({ sent: [unnamable, stored()] });

    expect(publish).not.toThrow();
    expect(published().map(({ event }) => event.id)).toEqual(['msg_aaaaaaaaaaaaaaaaaaaa']);
  });
});
