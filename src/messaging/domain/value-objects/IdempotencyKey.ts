import { DomainError } from '@/shared/domain/DomainError';
import type { MessageId } from './MessageId';

// ADRs 0005 and 0018: the sender's label for a message, so that sending it again stores nothing
// new. ASCII only, so two keys that look alike are alike.
// The send tool advertises the format in its schema too (ADR 0017).
export const idempotencyKeyFormat = /^[A-Za-z0-9._:-]{1,128}$/;

export class IdempotencyKey {
  private constructor(readonly value: string) {}

  static create(value: string): IdempotencyKey {
    if (!idempotencyKeyFormat.test(value)) {
      throw DomainError.createValidation(
        'invalid_argument',
        'idempotency_key must be 1 to 128 characters of A-Z, a-z, 0-9, ".", "_", ":" and "-".',
        { argument: 'idempotency_key' },
      );
    }
    return new IdempotencyKey(value);
  }

  // A stored key was checked when its message was sent.
  static fromPrimitives(value: string): IdempotencyKey {
    return new IdempotencyKey(value);
  }

  // ADR 0005: other content under a key already used is refused, naming the first message stored
  // under it.
  conflictWith(existing: MessageId): DomainError {
    return DomainError.createConflict(
      'idempotency_key_conflict',
      `You already sent ${existing.value} with the idempotency key "${this.value}" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
      { existing: existing.value },
    );
  }

  toPrimitives(): string {
    return this.value;
  }
}
