import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrations as storeMigrations } from '@/shared/infrastructure/sqlite/migrations';
import { openStore } from '@/shared/infrastructure/sqlite/openStore';
import type { OpenOutcome } from './storeOpener.worker';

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

  it('holds a store it reopens exclusively too, so a second opener is refused as locked', () => {
    openStore(path, migrations).close();
    const store = openStore(path, migrations);

    const open = () => openStore(path, migrations);

    expect(open).toThrow('database is locked');
    store.close();
  });

  it('lets exactly one of two openers racing for a fresh file hold it, and refuses the other as locked', async () => {
    const nextMessage = <T>(opener: Worker) =>
      new Promise<T>((resolve) => {
        opener.onmessage = (event: MessageEvent<T>) => resolve(event.data);
      });
    // Fresh threads each time: two warm ones never interleaved in 40 tries, cold ones in half.
    const race = async (racePath: string) => {
      const openers = [0, 1].map(
        () => new Worker(new URL('./storeOpener.worker.ts', import.meta.url).href),
      );
      const gate = new SharedArrayBuffer(8);
      const flags = new Int32Array(gate);
      const outcomes = openers.map((opener) => nextMessage<OpenOutcome>(opener));
      openers.forEach((opener) => {
        opener.postMessage({ path: racePath, migrations: storeMigrations, gate });
      });
      while (Atomics.load(flags, 1) < openers.length) {
        await Bun.sleep(0);
      }
      Atomics.store(flags, 0, 1);
      Atomics.notify(flags, 0);
      const settled = await Promise.all(outcomes);
      const closed = openers.map((opener) => nextMessage(opener));
      openers.forEach((opener) => {
        opener.postMessage('close');
      });
      await Promise.all(closed);
      openers.forEach((opener) => {
        opener.terminate();
      });
      return settled;
    };

    // Looped in one warm process: a single run hides the race (bun-runtime-facts).
    const races = [];
    for (let run = 0; run < 16; run += 1) {
      races.push(await race(join(directory, `race-${run}.db`)));
    }

    races.forEach((outcomes) => {
      expect(outcomes).toContainEqual({ opened: true });
      expect(outcomes).toContainEqual({ opened: false, reason: 'database is locked' });
    });
  }, 30_000);

  it('refuses a query whose named parameter is missing, instead of binding null', () => {
    const store = openStore(path, migrations);

    const read = () => store.query('select $body as body').get({});

    expect(read).toThrow('Missing parameter "body"');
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
