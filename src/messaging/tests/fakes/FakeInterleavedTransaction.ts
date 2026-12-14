import type { Transaction } from '@/shared/application/ports/Transaction';

// The invariant it serves (#271): for every point between the transactions a write call opens
// where a removal or a rotation can commit, the call is refused and writes nothing. It counts the
// transactions opened, and commits a pending operation just before the k-th one, over the inner
// transaction, so the operation never waits on itself.
export class FakeInterleavedTransaction implements Transaction {
  opened = 0;
  private pending: { before: number; operation: () => Promise<void> } | undefined;
  private pendingAfter: { after: number; operation: () => Promise<void> } | undefined;

  constructor(private readonly inner: Transaction) {}

  interleave(before: number, operation: () => Promise<void>): void {
    this.opened = 0;
    this.pending = { before, operation };
  }

  // Commits the operation just after the k-th transaction commits, before its caller goes on.
  interleaveAfter(after: number, operation: () => Promise<void>): void {
    this.opened = 0;
    this.pendingAfter = { after, operation };
  }

  async run<Result>(work: () => Promise<Result>): Promise<Result> {
    this.opened += 1;
    const opened = this.opened;
    const pending = this.pending;
    if (pending?.before === opened) {
      this.pending = undefined;
      await pending.operation();
    }
    const result = await this.inner.run(work);
    const pendingAfter = this.pendingAfter;
    if (pendingAfter?.after === opened) {
      this.pendingAfter = undefined;
      await pendingAfter.operation();
    }
    return result;
  }
}
