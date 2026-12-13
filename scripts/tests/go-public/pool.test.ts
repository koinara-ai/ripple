import { describe, expect, it } from 'bun:test';
import { mapWithLimit } from '../../go-public/pool';

describe('mapWithLimit', () => {
  it('answers in the items order and never runs more than the limit at once', async () => {
    let running = 0;
    let peak = 0;

    const results = await mapWithLimit([5, 1, 4, 2, 3], 2, async (item) => {
      running++;
      peak = Math.max(peak, running);
      await Bun.sleep(item);
      running--;
      return item * 10;
    });

    expect(results).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });

  it('rejects when one item fails', async () => {
    const failing = mapWithLimit([1, 2], 2, async (item) => {
      throw new Error(`item ${item}`);
    });

    await expect(failing).rejects.toThrow('item');
  });

  it('answers an empty list', async () => {
    expect(await mapWithLimit([], 4, async () => 1)).toEqual([]);
  });
});
