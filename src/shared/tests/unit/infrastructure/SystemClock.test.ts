import { describe, expect, it } from 'bun:test';
import { SystemClock } from '@/shared/infrastructure/SystemClock';

describe('The system clock', () => {
  it('tells the current time of the machine', () => {
    const before = Date.now();

    const now = new SystemClock().now().getTime();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });
});
