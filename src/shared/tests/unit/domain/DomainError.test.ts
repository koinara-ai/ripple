import { describe, expect, it } from 'bun:test';
import { DomainError, type DomainErrorType } from '@/shared/domain/DomainError';

describe('A domain error', () => {
  it.each<[DomainErrorType, DomainError]>([
    ['notFound', DomainError.createNotFound('message_unknown', 'No such message.')],
    ['validation', DomainError.createValidation('invalid_argument', 'Bad argument.')],
    ['conflict', DomainError.createConflict('not_sender', 'Not yours.')],
  ])('tells its type, %s, as its factory made it', (type, error) => {
    expect(error.type).toBe(type);
  });

  it('is named DomainError where it is printed', () => {
    const error = DomainError.createConflict('not_sender', 'Not yours.');

    expect(error.name).toBe('DomainError');
  });
});
