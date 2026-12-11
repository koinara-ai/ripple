import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import { WaitTimeout } from '../../../domain/value-objects/WaitTimeout';

const now = new Date('2026-12-11T09:30:12.345Z');

describe('WaitTimeout', () => {
  it('ends a wait the given number of seconds from now', () => {
    const timeout = WaitTimeout.create(30);

    const deadline = timeout.deadlineFrom(now);

    expect(deadline.toISOString()).toBe('2026-12-11T09:30:42.345Z');
  });

  it('lasts 50 seconds by default', () => {
    const timeout = WaitTimeout.byDefault();

    const deadline = timeout.deadlineFrom(now);

    expect(deadline.toISOString()).toBe('2026-12-11T09:31:02.345Z');
  });

  it('accepts 0, which checks without waiting, and 600, the longest wait', () => {
    const timeouts = [0, 600].map(WaitTimeout.create);

    const deadlines = timeouts.map((timeout) => timeout.deadlineFrom(now).toISOString());

    expect(deadlines).toEqual(['2026-12-11T09:30:12.345Z', '2026-12-11T09:40:12.345Z']);
  });

  it('refuses a value that is not an integer from 0 to 600 as an invalid timeout_seconds', () => {
    const values = [-1, 601, 900, 1.5];

    const refusals = values.map((seconds) => {
      try {
        WaitTimeout.create(seconds);
        return 'accepted';
      } catch (error) {
        return error instanceof DomainError
          ? { code: error.code, message: error.message, ...error.details }
          : 'unknown';
      }
    });

    expect(refusals).toEqual(
      values.map(() => ({
        code: 'invalid_argument',
        message: 'timeout_seconds must be an integer from 0 to 600.',
        argument: 'timeout_seconds',
      })),
    );
  });
});
