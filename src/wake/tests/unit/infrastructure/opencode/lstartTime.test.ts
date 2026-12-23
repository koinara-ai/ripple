import { describe, expect, it } from 'bun:test';
import { lstartTime } from '@/wake/infrastructure/adapters/opencode/lstartTime';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

describe("Reading ps's lstart", () => {
  it.each(months.map((month, index) => [month, index]))('reads %s', (month, index) => {
    expect(lstartTime(`Wed ${month} 23 22:27:49 2026`)).toBe(
      Date.UTC(2026, index as number, 23, 22, 27, 49),
    );
  });
  it('reads a one-digit day padded with a space, and the line end ps prints', () => {
    expect(lstartTime('Thu Dec  3 01:02:03 2026    \n')).toBe(Date.UTC(2026, 11, 3, 1, 2, 3));
  });
  it.each([
    ['nothing', ''],
    ['text before', 'x Wed Dec 23 22:27:49 2026'],
    ['text after', 'Wed Dec 23 22:27:49 2026 x'],
    ['a month name ps never prints', 'Wed Dez 23 22:27:49 2026'],
    ['two dates', 'Wed Dec 23 22:27:49 2026\nWed Dec 23 22:27:50 2026'],
  ])('refuses %s', (_case, text) => {
    expect(lstartTime(text)).toBeUndefined();
  });
});
