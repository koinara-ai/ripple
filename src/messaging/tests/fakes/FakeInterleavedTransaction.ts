import type { Transaction } from '@/shared/application/ports/Transaction';

// The invariant it serves (#271): for every point between the transactions a write call opens
// where a removal or a rotation can commit, the call is refused and writes nothing. It counts the
// transactions opened, and commits a pending operation just before the k-th one, over the inner
// transaction, so the operation never waits on itself.
export class FakeInterleavedTransaction implements Transaction {
  opened = 0;
  private pending: { before: number; operation: () => Promise<void> } | undefined;

  constructor(private readonly inner: Transaction) {}

  interleave(before: number, operation: () => Promise<void>): void {
    this.opened = 0;
    this.pending = { before, operation };
  }

  async run<Result>(work: () => Promise<Result>): Promise<Result> {
    this.opened += 1;
    const pending = this.pending;
    if (pending?.before === this.opened) {
      this.pending = undefined;
      await pending.operation();
    }
    return this.inner.run(work);
  }
}
