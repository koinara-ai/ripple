import type { Transaction } from '@/shared/application/ports/Transaction';
import { ImmediateTransaction } from './ImmediateTransaction';

// Counts the transactions a call opens, around another transaction.
export class FakeCountingTransaction implements Transaction {
  private opened = 0;

  constructor(private readonly inner: Transaction = new ImmediateTransaction()) {}

  run<Result>(work: () => Promise<Result>): Promise<Result> {
    this.opened += 1;
    return this.inner.run(work);
  }

  count(): number {
    return this.opened;
  }
}
