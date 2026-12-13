import { describe, expect, it } from 'bun:test';
import { type Reader, readKept } from '@/messaging/infrastructure/adapters/HookRun';

const megabyte = 1024 * 1024;

// A pipe a hook floods: it hands out fresh chunks, and waits before its end until the test lets it
// end, so the test can look at what the read still holds while it is going on.
const floodingPipe = (chunks: number) => {
  const handedOut: WeakRef<ArrayBuffer>[] = [];
  let letEnd: () => void = () => {};
  const ending = new Promise<void>((resolve) => {
    letEnd = resolve;
  });
  let given = 0;
  let isWaiting = false;
  const reader: Reader = {
    read: async () => {
      if (given === chunks) {
        isWaiting = true;
        await ending;
        return { done: true };
      }
      given += 1;
      const value = new Uint8Array(megabyte).fill(65);
      handedOut.push(new WeakRef(value.buffer));
      return { done: false, value };
    },
    cancel: async () => {},
  };
  return { reader, handedOut, letEnd, isWaiting: () => isWaiting };
};

describe('A capped read of a pipe', () => {
  it('keeps the first bytes and counts every one', async () => {
    const pipe = floodingPipe(3);
    const sizes: number[] = [];

    const reading = readKept(pipe.reader, 1_000, (size) => sizes.push(size));
    pipe.letEnd();
    const read = await reading;

    expect(read.size).toBe(3 * megabyte);
    expect(read.bytes).toEqual(new Uint8Array(1_000).fill(65));
    expect(sizes).toEqual([megabyte, 2 * megabyte, 3 * megabyte]);
  });

  it('holds none of the chunks a flood handed it while the flood goes on', async () => {
    const pipe = floodingPipe(64);

    const reading = readKept(pipe.reader, 8_192, () => {});
    while (!pipe.isWaiting()) {
      await Bun.sleep(0);
    }
    Bun.gc(true);
    const stillHeld = pipe.handedOut.filter((chunk) => chunk.deref() !== undefined).length;
    pipe.letEnd();
    await reading;

    expect(stillHeld).toBeLessThanOrEqual(1);
  });
});
