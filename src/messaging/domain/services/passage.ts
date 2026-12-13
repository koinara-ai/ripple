import type { GatedMessage, InitialState, Trust } from '@/messaging/domain/entities/Message';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Body } from '@/messaging/domain/value-objects/Body';
import type { GateOutcome } from '@/messaging/domain/value-objects/GateState';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import type { Reason } from '@/messaging/domain/value-objects/Reason';
import type { Maybe } from '@/shared/domain/Maybe';

// How one message came through its gates (ADR 0025): the outcome, the body and trust mark the
// hooks left, the sender's copy when a deliver hook rewrote the body, and whether any hook of its
// chains rewrote it.
export type Passage = {
  outcome: GateOutcome;
  body: Body;
  trust: Maybe<Trust>;
  senderBody: Maybe<Body>;
  rewritten: boolean;
};

export type Refused = Extract<GateOutcome, { verdict: 'refuse' }> & { to: AgentName };

// A message a hook refused, as its gates saw it, its trust mark included, with the hook that
// refused it and why: never stored, so its only trace is its refusal record (ADR 0025).
export type RefusedMessage = { message: GatedMessage; hook: HookName; reason: Reason };

// The chains that refused, in the order of `to`, each with its recipient.
export const refusalsOf = (
  passed: readonly { message: GatedMessage; passage: Passage }[],
): Refused[] =>
  passed.flatMap(({ message, passage: { outcome } }) =>
    outcome.verdict === 'refuse' ? [{ ...outcome, to: message.to }] : [],
  );

// The messages its chains refused, in the order of `to`.
export const refusedMessagesOf = (
  passed: readonly { message: GatedMessage; passage: Passage }[],
): RefusedMessage[] =>
  passed.flatMap(({ message, passage: { outcome, trust } }) =>
    outcome.verdict === 'refuse'
      ? [{ message: { ...message, trust }, hook: outcome.hook, reason: outcome.reason }]
      : [],
  );

// How a message its chains let through is stored: held by the hook that held it, or unread.
export const initialStateOf = (outcome: GateOutcome): InitialState => {
  if (outcome.verdict === 'hold') {
    const { hook, reason, tellSender, hooksRun } = outcome;
    return { state: 'held', hook, reason, tellSender, hooksRun };
  }
  return { state: 'unread' };
};
