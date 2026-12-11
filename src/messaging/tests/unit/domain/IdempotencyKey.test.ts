import { describe, expect, it } from 'bun:test';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { DomainError } from '@/shared/domain/DomainError';
import { invalidArgumentForm } from './invalidArgumentForm';

describe('IdempotencyKey', () => {
  it('accepts 1 to 128 letters, digits, dots, underscores, colons and hyphens, exactly', () => {
    const keys = ['a', 'result:task-42', 'Q_1.retry', 'k'.repeat(128)];

    const accepted = keys.map((key) => IdempotencyKey.create(key).toPrimitives());

    expect(accepted).toEqual(keys);
  });

  it('refuses any other key as an invalid argument', () => {
    const keys = ['', 'k'.repeat(129), 'with space', 'at@sign', 'café'];

    const refusals = keys.map((key) => {
      try {
        IdempotencyKey.create(key);
        return 'accepted';
      } catch (error) {
        return error instanceof DomainError
          ? { code: error.code, ...error.details, message: error.message }
          : 'unknown';
      }
    });

    expect(refusals).toEqual(
      keys.map(() => ({
        code: 'invalid_argument',
        argument: 'idempotency_key',
        message: invalidArgumentForm('idempotency_key'),
      })),
    );
  });
});
