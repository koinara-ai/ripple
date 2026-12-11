import { Database } from 'bun:sqlite';
import { describe, expect, it } from 'bun:test';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';

const createStore = () => {
  const database = new Database(':memory:', { strict: true });
  database.run('create table events (id integer primary key, label text not null) strict');
  return database;
};

const labels = (database: Database) =>
  database
    .query<{ label: string }, []>('select label from events order by id')
    .all()
    .map((row) => row.label);

describe('The SQLite transaction', () => {
  it('commits the work when it resolves and returns its result', async () => {
    const database = createStore();
    const transaction = new SqliteTransaction(database);

    const result = await transaction.run(async () => {
      database.run("insert into events (label) values ('sent')");
      return 'done';
    });

    expect(result).toBe('done');
    expect(labels(database)).toEqual(['sent']);
  });

  it('rolls back every write of a work that rejects', async () => {
    const database = createStore();
    const transaction = new SqliteTransaction(database);

    const run = transaction.run(async () => {
      database.run("insert into events (label) values ('half')");
      throw new Error('refused');
    });

    await expect(run).rejects.toThrow('refused');
    expect(labels(database)).toEqual([]);
  });

  it('runs works one at a time in arrival order, even when they await', async () => {
    const database = createStore();
    const transaction = new SqliteTransaction(database);
    const gate = Promise.withResolvers<void>();
    const slowWork = async () => {
      database.run("insert into events (label) values ('first-start')");
      await gate.promise;
      database.run("insert into events (label) values ('first-end')");
    };
    const fastWork = async () => {
      database.run("insert into events (label) values ('second')");
    };

    const runs = [transaction.run(slowWork), transaction.run(fastWork)];
    // Opens the gate only after every pending microtask ran, when an unserialized second work would have.
    setImmediate(() => gate.resolve());
    await Promise.all(runs);

    expect(labels(database)).toEqual(['first-start', 'first-end', 'second']);
  });

  it('keeps running later works after one rejects', async () => {
    const database = createStore();
    const transaction = new SqliteTransaction(database);
    const failing = transaction.run(async () => {
      throw new Error('refused');
    });

    const later = transaction.run(async () => {
      database.run("insert into events (label) values ('later')");
    });

    await expect(failing).rejects.toThrow('refused');
    await later;
    expect(labels(database)).toEqual(['later']);
  });
});
