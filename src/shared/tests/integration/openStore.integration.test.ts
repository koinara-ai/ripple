import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '@/shared/infrastructure/sqlite/openStore';

const migrations = [
  'create table notes (id integer primary key, body text not null) strict',
  'alter table notes add column author text',
];

describe('Opening the store', () => {
  let directory: string;
  let path: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-store-'));
    path = join(directory, 'ripple.db');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('runs every migration on a fresh file and records how many ran', () => {
    const store = openStore(path, migrations);

    const version = store.query<{ user_version: number }, []>('pragma user_version').get();

    expect(version?.user_version).toBe(2);
    expect(() => store.run("insert into notes (body, author) values ('hi', 'me')")).not.toThrow();
    store.close();
  });

  it('keeps committed rows across a restart and runs only the missing migrations', () => {
    const first = openStore(path, migrations.slice(0, 1));
    first.run("insert into notes (body) values ('kept')");
    first.close();

    const second = openStore(path, migrations);

    const rows = second
      .query<{ body: string; author: string | null }, []>('select body, author from notes')
      .all();
    expect(rows).toEqual([{ body: 'kept', author: null }]);
    second.close();
  });

  it('refuses a store written by a newer binary, naming both versions', () => {
    openStore(path, migrations).close();

    const open = () => openStore(path, migrations.slice(0, 1));

    expect(open).toThrow('store version 2 is newer than this binary supports (1)');
  });

  it('holds the file exclusively, so a second connection cannot read it', () => {
    const store = openStore(path, migrations);
    const intruder = new Database(path);

    const read = () => intruder.query('select count(*) from notes').get();

    expect(read).toThrow('database is locked');
    intruder.close();
    store.close();
  });

  it('writes in WAL mode with full synchronous commits and foreign keys on', () => {
    const store = openStore(path, migrations);

    const settings = {
      journal: store.query<{ journal_mode: string }, []>('pragma journal_mode').get()?.journal_mode,
      synchronous: store.query<{ synchronous: number }, []>('pragma synchronous').get()
        ?.synchronous,
      foreignKeys: store.query<{ foreign_keys: number }, []>('pragma foreign_keys').get()
        ?.foreign_keys,
    };

    expect(settings).toEqual({ journal: 'wal', synchronous: 2, foreignKeys: 1 });
    store.close();
  });
});
