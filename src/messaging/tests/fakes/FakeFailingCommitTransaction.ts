import type { Transaction } from '@/shared/application/ports/Transaction';
import { ImmediateTransaction } from './ImmediateTransaction';

// A transaction whose n-th run from a given point does all its work and then fails, as a commit
// that fails, so a test shows that nothing which must wait for the commit happened inside it.
// Every other run goes to the transaction as it is.
export class FakeFailingCommitTransaction implements Transaction {
  private failing: { runsLeft: number; failure: Error } | undefined;

  constructor(private readonly transaction: Transaction = new ImmediateTransaction()) {}

  failCommit(nth: number, failure: Error): void {
    this.failing = { runsLeft: nth, failure };
  }

  async run<Result>(work: () => Promise<Result>): Promise<Result> {
    const result = await this.transaction.run(work);
    if (this.failing !== undefined) {
      this.failing.runsLeft -= 1;
      if (this.failing.runsLeft === 0) {
        const { failure } = this.failing;
        this.failing = undefined;
        throw failure;
      }
    }
    return result;
  }
}
