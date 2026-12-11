import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0018: `msg_` and 20 random lowercase Crockford base32 characters, 100 random bits. It holds
// no time and no order, never contains `@`, and is compared exactly.
// The tools advertise the format in their schemas too (ADR 0017).
export const messageIdFormat = /^msg_[0-9a-hjkmnp-tv-z]{20}$/;
export const messageIdDescription = 'msg_ and 20 characters of 0-9 and a-z, without i, l, o and u';

export class MessageId {
  private constructor(readonly value: string) {}

  static generate(): MessageId {
    const crockfordAlphabet = '0123456789abcdefghjkmnpqrstvwxyz';
    const randomCharacterCount = 20;
    // 256 is a multiple of 32, so keeping five bits of each byte draws every character equally.
    const bytes = crypto.getRandomValues(new Uint8Array(randomCharacterCount));
    const characters = Array.from(bytes, (byte) => crockfordAlphabet[byte % 32]);
    return new MessageId(`msg_${characters.join('')}`);
  }

  static create(value: string, argument: string): MessageId {
    if (!MessageId.isWellFormed(value)) {
      throw DomainError.createValidation(
        'invalid_argument',
        `${argument} must be a message id: ${messageIdDescription}.`,
        { argument },
      );
    }
    return new MessageId(value);
  }

  static isWellFormed(value: string): boolean {
    return messageIdFormat.test(value);
  }

  // A stored id was checked when it was made.
  static fromPrimitives(value: string): MessageId {
    return new MessageId(value);
  }

  equals(other: MessageId): boolean {
    return this.value === other.value;
  }

  toPrimitives(): string {
    return this.value;
  }
}
