import { pageSize } from '@/messaging/domain/services/messagePage';
import { DomainError } from '@/shared/domain/DomainError';

// How many of the latest messages the operator asks for (ADR 0029). The answer has no next page,
// so it is at most one page.
export class LatestCount {
  private constructor(private readonly count: number) {}

  static create(count: number): LatestCount {
    if (!Number.isInteger(count) || count < 1 || count > pageSize) {
      throw DomainError.createValidation(
        'invalid_argument',
        `last must be an integer from 1 to ${pageSize}.`,
        { argument: 'last' },
      );
    }
    return new LatestCount(count);
  }

  toPrimitives(): number {
    return this.count;
  }
}
