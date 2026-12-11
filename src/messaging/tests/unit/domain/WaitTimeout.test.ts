import { describe, expect, it } from 'bun:test';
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

  it.todo('accepts 0, which checks without waiting, and 600, the longest wait');
  it.todo('refuses a value that is not an integer from 0 to 600 as an invalid timeout_seconds');
});
