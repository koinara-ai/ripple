import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { openStore } from '@/shared/infrastructure/sqlite/openStore';

describe("Ripple's migrations", () => {
  let directory: string;
  let path: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-migrations-'));
    path = join(directory, 'ripple.db');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('bring a store of the first schema up to date, keeping its agents', () => {
    const first = openStore(path, migrations.slice(0, 1));
    first.run(
      "insert into agents (name, token_hash, status) values ('builder-1', 'hash', 'active')",
    );
    first.close();

    const upgraded = openStore(path, migrations);

    const version = upgraded.query<{ user_version: number }, []>('pragma user_version').get();
    const agents = upgraded.query<{ name: string }, []>('select name from agents').all();
    const messages = upgraded.query<{ count: number }, []>(
      'select count(*) as count from messages',
    );
    expect(version?.user_version).toBe(migrations.length);
    expect(agents).toEqual([{ name: 'builder-1' }]);
    expect(messages.get()).toEqual({ count: 0 });
    upgraded.close();
  });

  it('bring a store of the 0.2.0 schema up to date, with its agents never seen', () => {
    const released = openStore(path, migrations.slice(0, 2));
    released.run(
      "insert into agents (name, token_hash, status) values ('builder-1', 'hash', 'active')",
    );
    released.close();

    const upgraded = openStore(path, migrations);

    const agents = upgraded
      .query<{ name: string; last_seen_at: string | null }, []>(
        'select name, last_seen_at from agents',
      )
      .all();
    expect(agents).toEqual([{ name: 'builder-1', last_seen_at: null }]);
    upgraded.close();
  });
});
