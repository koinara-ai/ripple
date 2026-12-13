import type { Body } from '@/messaging/domain/value-objects/Body';
import type { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import type { Kind } from '@/messaging/domain/value-objects/Kind';
import type { NonEmptyList } from '@/shared/domain/NonEmptyList';
import { type AddressedDelivery, type Delivery, Message, type MessageDraft } from './Message';

// Every recipient's message, each as its own gates left it (ADR 0025).
export type SendDraft = Omit<MessageDraft, 'recipient' | keyof Delivery> & {
  deliveries: NonEmptyList<AddressedDelivery>;
};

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

  // The first message holds the key, so it carries the rewrite mark of every chain (ADR 0025).
  static create({ deliveries, ...draft }: SendDraft): Send {
    const [delivery, ...others] = deliveries;
    const rewritten = deliveries.some((each) => each.rewritten);
    const first = Message.send({ ...draft, ...delivery, rewritten });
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

  // One key covers the whole send, so the rewrite mark of its first message spares the body of
  // every message from the comparison (ADR 0025).
  checkRepeatedBy(content: SendContent): void {
    if (!this.repeats(content)) {
      throw content.key.conflictWith(this.first.id);
    }
  }

  repeats({ to, kind, body }: SendContent): boolean {
    const content = { kind, body };
    const messages = this.messages();
    const isRewritten = this.first.isRewritten();
    return (
      to.length === messages.length &&
      to.every((address, position) => {
        const message = messages[position];
        const addressed = { ...content, to: address };
        // Stryker disable next-line OptionalChaining: tsc rejects it; position is always within messages, whose length to.length equals
        return isRewritten ? message?.repeatsApartFromBody(addressed) : message?.repeats(addressed);
      })
    );
  }
}
