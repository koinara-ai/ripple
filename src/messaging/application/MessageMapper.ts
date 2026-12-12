import type { Message } from '@/messaging/domain/entities/Message';
import type { Page } from '@/messaging/domain/services/messagePage';
import type { MessageDto } from './MessageDto';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { ReceiptDto } from './ReceiptDto';

// Builds the wire's shapes of a message once, for the tools and the operator API alike, with the
// envelope before anything else and no field that has no value.
export class MessageMapper {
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
      state: primitives.state,
      ...(primitives.question === undefined ? {} : { question: primitives.question }),
    };
  }

  static toMessage(message: Message): MessageDto {
    return { ...MessageMapper.toSummary(message), body: message.toPrimitives().body };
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
