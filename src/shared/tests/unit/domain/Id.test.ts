import { describe, expect, it } from 'bun:test';
import { Id } from '@/shared/domain/Id';

describe('Id', () => {
  it('is never drawn twice', () => {
    const count = 1000;

    const ids = new Set(Array.from({ length: count }, () => Id.generate().toPrimitives()));

    expect(ids.size).toBe(count);
  });

  it('reads back the id it was stored as', () => {
    const stored = Id.generate().toPrimitives();

    const id = Id.fromPrimitives(stored);

    expect(id.toPrimitives()).toBe(stored);
  });
});
