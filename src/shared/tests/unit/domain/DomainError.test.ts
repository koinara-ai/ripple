import { describe, expect, it } from 'bun:test';
import { DomainError } from '@/shared/domain/DomainError';

describe('A domain error', () => {
  it('is named DomainError where it is printed', () => {
    const error = DomainError.createConflict('not_sender', 'Not yours.');

    expect(error.name).toBe('DomainError');
  });
});

describe('A reworded refusal', () => {
  it('keeps its code and details, with the new message', () => {
    const refusal = DomainError.createNotFound('recipient_unknown', 'No agent "x".', { to: 'x' });

    const reworded = refusal.reworded('For the operator.');

    expect([reworded.code, reworded.details, reworded.message]).toEqual([
      'recipient_unknown',
      { to: 'x' },
      'For the operator.',
    ]);
  });
});
