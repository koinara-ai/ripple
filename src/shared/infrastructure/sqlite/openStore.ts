import { Database } from 'bun:sqlite';

// ADR 0012: the daemon holds the store exclusively for as long as it runs. The locking mode is
// set before the first access; the forward-only migrations then run, each with its version bump.
export const openStore = (path: string, migrations: string[]): Database => {
  const database = new Database(path, { create: true, strict: true });
  database.run('pragma locking_mode = exclusive');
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
