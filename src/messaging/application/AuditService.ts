import type { Message } from '@/messaging/domain/entities/Message';
import type { RefusedMessage } from '@/messaging/domain/services/passage';
import type { AuditPoint, Hook, HookSubject } from '@/messaging/domain/value-objects/Hook';
import type { HookSet } from '@/messaging/domain/value-objects/HookSet';
import type { AuditEventDto } from './AuditEventDto';
import type { CommittedChanges } from './CommittedChanges';
import { MessageMapper } from './MessageMapper';
import type { AuditEvents, AuditHook } from './ports/AuditEvents';

type Audited = { point: AuditPoint; subject: HookSubject; event: AuditEventDto };

// A stored message's event adds when it was sent and the state its commit stored.
const storedEvent = (point: AuditPoint, message: Message): Audited => {
  const subject = message.atTheGates();
  return {
    point,
    subject,
    event: {
      ...MessageMapper.toHookFields(subject),
      sent_at: message.sentAt().toISOString(),
      state: message.wireState(),
    },
  };
};

// A held event adds the hook that holds the message and its reason.
const heldEvent = (message: Message): Audited => {
  const { point, subject, event } = storedEvent('held', message);
  const stoppedBy = message.holdOf().fold(
    // Stryker disable next-line ArrowFunction: a held message always has a hold
    () => ({}),
    ({ hook, reason }) => ({ hook: hook.value, reason }),
  );
  return { point, subject, event: { ...event, ...stoppedBy } };
};

// A message stored held gives its sent event, then its held event.
const sentEvents = (message: Message): Audited[] =>
  message.isHeld()
    ? [storedEvent('sent', message), heldEvent(message)]
    : [storedEvent('sent', message)];

// A message never stored has no state and no sent_at, and its id is the one drawn for its gates.
const refusedEvent = ({ message, hook, reason }: RefusedMessage): Audited => ({
  point: 'refused',
  subject: message,
  event: { ...MessageMapper.toHookFields(message), hook: hook.value, reason: reason.value },
});

const auditHookOf = (hook: Hook): AuditHook[] =>
  hook.command().fold(
    // Stryker disable next-line ArrowFunction,ArrayDeclaration: an audit hook always runs a command (HookSet)
    () => [],
    ({ run, timeoutMs }) => [{ name: hook.name, run, timeoutMs }],
  );

// The one service that publishes audit events (ADR 0025, "Delivery"): it builds them from what a
// commit changed, as a use case reports it, matches each with the audit hooks of its point, and
// hands both to the audit-events port, an event no hook matches included. As NewsService does
// for the notifier, it guards that work: nothing that throws after the commit fails the use case.
export class AuditService {
  constructor(
    private readonly hookSet: HookSet,
    private readonly auditEvents: AuditEvents,
  ) {}

  // One event for each state change the commit made, after it and outside its transaction.
  // Stryker disable ArrayDeclaration: a default holding a string throws inside the guard, so it publishes nothing, as the empty default
  afterCommit({
    sent = [],
    released = [],
    heldOrRejected = [],
    read = [],
    acknowledged = [],
    refused = [],
  }: CommittedChanges): void {
    // Stryker restore ArrayDeclaration
    // Each message's events are built, matched and published on their own, after the commit: a
    // throw anywhere in that work loses those events and never reaches the client.
    const builds: (() => Audited[])[] = [
      ...sent.map((message) => () => sentEvents(message)),
      ...released.map((message) => () => [storedEvent('released', message)]),
      ...heldOrRejected.map((message) => () => [
        message.isHeld() ? heldEvent(message) : storedEvent('rejected', message),
      ]),
      ...read.map((message) => () => [storedEvent('read', message)]),
      ...acknowledged.map((message) => () => [storedEvent('acknowledged', message)]),
      ...refused.map((message) => () => [refusedEvent(message)]),
    ];
    for (const build of builds) {
      this.publish(build);
    }
  }

  private publish(build: () => Audited[]): void {
    try {
      for (const { point, subject, event } of build()) {
        const hooks = this.hookSet
          .auditHooks()
          .filter((hook) => hook.point === point && hook.matches(subject))
          .flatMap(auditHookOf);
        this.auditEvents.publish({ point, event, hooks });
      }
    } catch {
      // The commit has succeeded: the events are lost, and the store stays the record (ADR 0004).
    }
  }
}
