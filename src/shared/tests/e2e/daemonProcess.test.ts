import { describe, expect, it, spyOn } from 'bun:test';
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

  // A CI runner's wall clock stepped back about 420 ms mid-case and the reads went on (#433).
  it('keeps its deadline when the wall clock steps back', async () => {
    const realNow = Date.now;
    let calls = 0;
    const wallClock = spyOn(Date, 'now').mockImplementation(() => {
      calls += 1;
      return calls === 1 ? realNow() : realNow() - 450;
    });
    let reads = 0;

    try {
      await readOnceSettled(
        async () => {
          reads += 1;
        },
        () => false,
        500,
      );
    } finally {
      wallClock.mockRestore();
    }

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
