import type { Database } from 'bun:sqlite';
import type { Transaction } from '@/shared/application/ports/Transaction';

// ADR 0012: one work at a time, in arrival order, on the daemon's one connection. bun:sqlite's own
// transaction() takes a synchronous function, so an await inside it would commit too early.
export class SqliteTransaction implements Transaction {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly database: Database) {}

  run<Result>(work: () => Promise<Result>): Promise<Result> {
    const result = this.queue.then(() => this.runAlone(work));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async runAlone<Result>(work: () => Promise<Result>): Promise<Result> {
    this.database.run('begin immediate');
    try {
      const result = await work();
      this.database.run('commit');
      return result;
    } catch (error) {
      // SQLite rolls back by itself after some failures (full disk, I/O); a second rollback would
      // replace the real cause with "no transaction is active".
      if (this.database.inTransaction) {
        this.database.run('rollback');
      }
      throw error;
    }
  }
}
