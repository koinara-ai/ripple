import { Database } from 'bun:sqlite';

const lockAttemptsFor = 250;

// Exclusive locking mode keeps every lock it takes, a failed attempt's included: two openers of a
// fresh file could each keep a shared lock and refuse each other's write, leaving neither (#191).
// So a refused attempt closes, dropping its lock, and tries again after a random pause until
// the deadline: one of two racers wins, and an opener that finds a holder is refused as locked.
const lockExclusively = (path: string): Database => {
  const deadline = Date.now() + lockAttemptsFor;
  for (;;) {
    const database = new Database(path, { create: true, strict: true });
    database.run('pragma locking_mode = exclusive');
    try {
      database.run('begin exclusive');
      database.run('commit');
      return database;
    } catch (error) {
      database.close();
      // Stryker disable next-line EqualityOperator: one millisecond more on a 250 ms deadline decides nothing
      if (Date.now() >= deadline) {
        throw error;
      }
      // Stryker disable next-line ArithmeticOperator,CallExpression: the pause only breaks retry ties and spares the CPU, which no test observes
      Bun.sleepSync(1 + Math.random() * 10);
    }
  }
};

// ADR 0012: the daemon holds the store exclusively for as long as it runs, from its first lock;
// the forward-only migrations then run, each with its version bump.
export const openStore = (path: string, migrations: string[]): Database => {
  const database = lockExclusively(path);
  database.run('pragma journal_mode = wal');
  database.run('pragma synchronous = full');
  database.run('pragma foreign_keys = on');
  const version =
    database.query<{ user_version: number }, []>('pragma user_version').get()?.user_version ?? 0;
  if (version > migrations.length) {
    database.close();
    throw new Error(
      `The store version ${version} is newer than this binary supports (${migrations.length}); use a newer ripple`,
    );
  }
  migrations.slice(version).forEach((migration, index) => {
    database.transaction(() => {
      database.run(migration);
      database.run(`pragma user_version = ${version + index + 1}`);
    })();
  });
  return database;
};
