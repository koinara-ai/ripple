import { DomainError } from '@/shared/domain/DomainError';
import type { NonEmptyList } from '@/shared/domain/NonEmptyList';

// ADR 0026: one send reaches at most this many agents. It bounds what one mistaken send stores and
// wakes. The send tool advertises it in its schema too (ADR 0017).
export const recipientLimit = 20;

// The addresses one send names (ADR 0026), in the order given. Each is judged later, after the
// idempotency key, because a replay is answered before any address is (ADR 0026).
export class Addresses {
  private constructor(private readonly addresses: NonEmptyList<string>) {}

  static create(values: string[]): Addresses {
    const [first, ...others] = values;
    if (first === undefined || values.length > recipientLimit) {
      throw DomainError.createValidation(
        'invalid_argument',
        `to must name 1 to ${recipientLimit} agents.`,
        { argument: 'to' },
      );
    }
    const repeated = values.find((value, position) => values.indexOf(value) !== position);
    if (repeated !== undefined) {
      throw DomainError.createValidation(
        'invalid_argument',
        `to names ${repeated} more than once: name each agent once.`,
        { argument: 'to' },
      );
    }
    return new Addresses([first, ...others]);
  }

  list(): NonEmptyList<string> {
    return [...this.addresses];
  }
}
