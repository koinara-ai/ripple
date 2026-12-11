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

  it('holds a present value that is falsy, such as 0 or an empty string', () => {
    const values = [Maybe.fromNullable(0), Maybe.fromNullable('')];

    const read = values.map((maybe) => ({
      isSome: maybe.isSome(),
      isNone: maybe.isNone(),
      mapped: maybe.map(String).getOrThrow(),
      folded: maybe.fold(() => 'none', String),
    }));

    expect(read).toEqual([
      { isSome: true, isNone: false, mapped: '0', folded: '0' },
      { isSome: true, isNone: false, mapped: '', folded: '' },
    ]);
  });

  it('is empty for null', () => {
    const maybe = Maybe.fromNullable<number>(null);

    expect(maybe.isNone()).toBe(true);
  });

  it('refuses to read an empty value', () => {
    const maybe = Maybe.none<number>();

    const read = () => maybe.getOrThrow();

    expect(read).toThrow('Read an empty Maybe');
  });
});
