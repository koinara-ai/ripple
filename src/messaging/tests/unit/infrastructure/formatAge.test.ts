import { describe, expect, it } from 'bun:test';
import { formatAge } from '@/messaging/infrastructure/cli/WaitingCommandHandler';

describe('The age of what waits', () => {
  it.each([
    [0, '0s'],
    [59, '59s'],
    [60, '1m'],
    [3_599, '59m'],
    [3_600, '1h'],
    [86_399, '23h'],
    [86_400, '1d'],
    [200_000, '2d'],
    [-5, '0s'],
  ])('reads %p seconds as %p, in its largest whole unit', (seconds, age) => {
    expect(formatAge(seconds)).toBe(age);
  });
});
