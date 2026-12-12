import { describe, expect, it } from 'bun:test';
import { DomainError } from '@/shared/domain/DomainError';

describe('A domain error', () => {
  it('is named DomainError where it is printed', () => {
    const error = DomainError.createConflict('not_sender', 'Not yours.');

    expect(error.name).toBe('DomainError');
  });
});
