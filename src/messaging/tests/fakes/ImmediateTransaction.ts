import type { Transaction } from '../../../shared/application/ports/Transaction';

// Runs the work at once: InMemory repositories need no isolation in single-threaded unit tests.
export class ImmediateTransaction implements Transaction {
  run<Result>(work: () => Promise<Result>): Promise<Result> {
    return work();
  }
}
