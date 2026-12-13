import { describe, expect, it } from 'bun:test';
import type { GatedMessage } from '@/messaging/domain/entities/Message';
import { type Passage, refusedMessagesOf } from '@/messaging/domain/services/passage';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { Maybe } from '@/shared/domain/Maybe';

const body = Body.create('Ready for review.');

const gated = (to: string): GatedMessage => {
  const id = MessageId.generate();
  return {
    id,
    kind: Kind.create('note'),
    from: AgentName.create('lead'),
    to: AgentName.create(to),
    conversation: id,
    replyTo: Maybe.none(),
    trust: Maybe.none(),
    body,
  };
};

const passed = (outcome: Passage['outcome']): Passage => ({
  outcome,
  body,
  trust: Maybe.some('untrusted'),
  senderBody: Maybe.none(),
  rewritten: false,
});

describe('The messages its chains refused', () => {
  it('are the refused ones alone, in order, each with the trust mark its hooks left', () => {
    const hook = HookName.parse('outside').getOrThrow();
    const reason = Reason.parse('Not to this agent.').getOrThrow();
    const [through, refused] = [gated('builder'), gated('reviewer')];

    const messages = refusedMessagesOf([
      { message: through, passage: passed({ verdict: 'pass', body }) },
      {
        message: refused,
        passage: passed({ verdict: 'refuse', hook, reason, tellSender: true }),
      },
    ]);

    expect(messages).toEqual([
      { message: { ...refused, trust: Maybe.some('untrusted') }, hook, reason },
    ]);
  });
});
