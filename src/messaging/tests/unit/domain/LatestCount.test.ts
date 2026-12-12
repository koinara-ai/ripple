import { describe, expect, it } from 'bun:test';
import { LatestCount } from '@/messaging/domain/value-objects/LatestCount';
import { invalidArgumentForm } from './invalidArgumentForm';

describe('The count of latest messages', () => {
  it('holds an integer from 1 to 100', () => {
    const counts = [1, 100].map((count) => LatestCount.create(count).toPrimitives());

    expect(counts).toEqual([1, 100]);
  });

  it('refuses 0, 101, a fraction and no number, naming last', () => {
    const creations = [0, 101, 2.5, Number.NaN].map((count) => () => LatestCount.create(count));

    for (const create of creations) {
      expect(create).toThrow(
        expect.objectContaining({
          code: 'invalid_argument',
          message: invalidArgumentForm('last'),
          details: { argument: 'last' },
        }),
      );
    }
  });
});
