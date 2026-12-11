import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Body } from '@/messaging/domain/value-objects/Body';
import type { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import type { Kind } from '@/messaging/domain/value-objects/Kind';
import type { NonEmptyList } from '@/shared/domain/NonEmptyList';
import { Message, type MessageDraft } from './Message';

export type SendDraft = Omit<MessageDraft, 'recipient'> & { recipients: NonEmptyList<AgentName> };

// What makes a send the same send again (ADR 0005): its recipients by the addresses as sent, in
// order, which a retry repeats before Ripple judges them (ADR 0026). The key is the one the send
// was found by, which a refusal names.
export type SendContent = {
  kind: Kind;
  body: Body;
  to: NonEmptyList<string>;
  key: IdempotencyKey;
};

// The messages of one send (ADR 0026): its first message, which keeps the idempotency key, and
// those sent with it, in commit order. Its key names the whole send, so a retry is judged against
// every message of it, never one alone.
export class Send {
  private constructor(
    private readonly first: Message,
    private readonly later: Message[],
  ) {}

  static create({ recipients: [recipient, ...others], ...draft }: SendDraft): Send {
    const first = Message.send({ ...draft, recipient });
    return new Send(
      first,
      others.map((other) => first.sendAlsoTo(other)),
    );
  }

  static fromStored(first: Message, later: Message[]): Send {
    return new Send(first, later);
  }

  messages(): NonEmptyList<Message> {
    return [this.first, ...this.later];
  }

  checkRepeatedBy({ to, key, ...content }: SendContent): void {
    const messages = this.messages();
    const repeated =
      to.length === messages.length &&
      // Stryker disable next-line OptionalChaining: tsc rejects it; position is always within messages, whose length to.length equals
      to.every((address, position) => messages[position]?.repeats({ ...content, to: address }));
    if (!repeated) {
      throw key.conflictWith(this.first.id);
    }
  }
}
