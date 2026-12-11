import { describe, expect, it } from 'bun:test';
import { Maybe } from '@/shared/domain/Maybe';

describe('Maybe', () => {
  it('holds a present value that can be mapped and read', () => {
    const maybe = Maybe.fromNullable(2);

    const doubled = maybe.map((value) => value * 2);

    expect(doubled.isSome()).toBe(true);
    expect(doubled.getOrThrow()).toBe(4);
  });

  it('is empty for a missing value and folds to the fallback', () => {
    const maybe = Maybe.fromNullable<number>(undefined);

    const folded = maybe.fold(
      () => 'none',
      (value) => `some ${value}`,
    );

    expect(maybe.isNone()).toBe(true);
    expect(folded).toBe('none');
  });

  it('refuses to read an empty value', () => {
    const maybe = Maybe.none<number>();

    const read = () => maybe.getOrThrow();

    expect(read).toThrow();
  });
});
