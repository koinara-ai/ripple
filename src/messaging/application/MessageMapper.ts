import type { GatedMessage, Message } from '@/messaging/domain/entities/Message';
import type { Page } from '@/messaging/domain/services/messagePage';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { AuditEventDto } from './AuditEventDto';
import type { HeldEntryDto } from './HeldEntryDto';
import type { HoldSummaryDto } from './HoldSummaryDto';
import type { MessageDto } from './MessageDto';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { ReceiptDto } from './ReceiptDto';
import type { WaitingSummaryDto } from './WaitingListDto';

// Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
const absent = () => ({});

// Builds the wire's shapes of a message once, for the tools and the operator API alike, with the
// envelope before anything else and no field that has no value.
export class MessageMapper {
  // The fields a command hook reads of a message at every hook point (ADR 0025, "Input"): a gate
  // adds the body, and an audit event what its point adds, never the body.
  static toHookFields({
    id,
    kind,
    from,
    to,
    conversation,
    replyTo,
    trust,
  }: GatedMessage): Pick<
    AuditEventDto,
    'id' | 'kind' | 'from' | 'to' | 'conversation' | 'reply_to' | 'trust'
  > {
    return {
      id: id.value,
      kind: kind.value,
      from: from.value,
      to: to.value,
      conversation: conversation.value,
      ...replyTo.fold(absent, (repliedTo) => ({ reply_to: repliedTo.value })),
      ...trust.fold(absent, (mark) => ({ trust: mark })),
    };
  }

  static toSummary(message: Message): MessageSummaryDto {
    const primitives = message.toPrimitives();
    return {
      id: primitives.id,
      kind: primitives.kind,
      from: primitives.sender,
      to: primitives.recipient,
      conversation: primitives.conversation,
      ...(primitives.replyTo === undefined ? {} : { reply_to: primitives.replyTo }),
      sent_at: primitives.sentAt,
      state: message.wireState(),
      ...(primitives.question === undefined ? {} : { question: primitives.question }),
    };
  }

  // As its recipient and the operator read it: the trust mark, when set, before the body, so a
  // model reads it first (ADR 0025).
  static toMessage(message: Message): MessageDto {
    const { trust, body } = message.toPrimitives();
    return {
      ...MessageMapper.toSummary(message),
      ...(trust === undefined ? {} : { trust }),
      body,
    };
  }

  // As a given agent reads it: its sender reads it as the send gate left it, with no trust mark
  // and its own copy of a body a deliver hook rewrote (ADR 0025).
  static toMessageFor(message: Message, reader: AgentName): MessageDto {
    if (!message.isSentBy(reader)) {
      return MessageMapper.toMessage(message);
    }
    const { body, senderBody } = message.toPrimitives();
    return { ...MessageMapper.toSummary(message), body: senderBody ?? body };
  }

  // A fact wait tells the sender of a held message (ADR 0025).
  static toHeldEntry(message: Message, fact: 'held' | 'rejected'): HeldEntryDto {
    const { hold } = message.toPrimitives();
    return {
      ...MessageMapper.toSummary(message),
      state: fact,
      // Stryker disable next-line OptionalChaining: a held or rejected fact is a held message's, which has a hold
      ...(hold?.tellSender ? { hook: hold.hook, reason: hold.reason } : {}),
    };
  }

  // A held message as the operator lists it, with its hook and reason (ADR 0025).
  static toHoldSummary(message: Message): HoldSummaryDto {
    const { hold } = message.toPrimitives();
    return {
      ...MessageMapper.toSummary(message),
      // Stryker disable next-line OptionalChaining,StringLiteral: the operator lists only held messages, which have a hold
      hook: hold?.hook ?? '',
      // Stryker disable next-line OptionalChaining,StringLiteral: the operator lists only held messages, which have a hold
      reason: hold?.reason ?? '',
    };
  }

  // What waits, as the operator lists it: a held message waits on the operator, whatever its kind.
  static toWaitingSummary(message: Message): WaitingSummaryDto {
    return message.isHeld()
      ? { ...MessageMapper.toHoldSummary(message), waits_for: 'release' }
      : { ...MessageMapper.toSummary(message), waits_for: 'answer' };
  }

  // The wire names the next page's cursor only when another page follows.
  static toNextCursor<Item>(page: Page<Item>): { next_cursor?: string } {
    return page.nextCursor.fold(
      () => ({}),
      (cursor) => ({ next_cursor: cursor.toPrimitives() }),
    );
  }

  // A receipt says the message is stored; a replay says so of every message of the earlier send
  // or reply (ADRs 0005 and 0026).
  static toReceipt(message: Message): ReceiptDto {
    const { id, conversation, recipient, sentAt } = message.toPrimitives();
    return { id, conversation, to: recipient, sent_at: sentAt, replay: false };
  }
}
