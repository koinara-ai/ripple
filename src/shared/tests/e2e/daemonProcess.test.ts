import { describe, expect, it } from 'bun:test';
import { readOnceSettled } from './daemonProcess';

describe('readOnceSettled', () => {
  // Each read of a daemon opens a connection that lingers in TIME_WAIT for about 30 s (#412).
  it('reads at most once every 50 ms while the reading has not settled', async () => {
    let reads = 0;

    await readOnceSettled(
      async () => {
        reads += 1;
      },
      () => false,
      500,
    );

    expect(reads).toBeLessThanOrEqual(11);
  });

  it('returns the first settled reading', async () => {
    let reads = 0;

    const reading = await readOnceSettled(
      async () => {
        reads += 1;
        return reads;
      },
      (count) => count === 3,
      2_000,
    );

    expect(reading).toBe(3);
  });
});
