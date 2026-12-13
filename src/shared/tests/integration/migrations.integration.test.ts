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

  it('add the link of a send to a store with messages, reading its older rows back with no link', () => {
    const before = openStore(path, migrations.slice(0, 2));
    before.run(
      `insert into agents (name, token_hash, status)
       values ('coordinator', 'hash-c', 'active'), ('builder-1', 'hash-b', 'active')`,
    );
    before.run(
      `insert into messages (id, kind, sender, recipient, conversation, sent_at, state, body,
         idempotency_key)
       values ('msg_3h8j2k5m7n9p1q4r6s8t', 'note', 'coordinator', 'builder-1',
         'msg_3h8j2k5m7n9p1q4r6s8t', '2026-12-11T09:30:12.345Z', 'unread', 'Build it.', 'k-1')`,
    );
    const stored = before.query('select * from messages').all();
    before.close();

    const upgraded = openStore(path, migrations);

    const version = upgraded.query<{ user_version: number }, []>('pragma user_version').get();
    const rows = upgraded.query('select * from messages').all();
    expect(version?.user_version).toBe(migrations.length);
    expect(rows).toEqual(stored.map((row) => ({ ...(row as object), sent_with: null })));
    upgraded.close();
  });

  it('add contacts to a store of the 0.6.1 schema, keeping its agents and messages, none scoped', () => {
    const released = openStore(path, migrations.slice(0, 5));
    released.run(
      `insert into agents (name, token_hash, status)
       values ('coordinator', 'hash-c', 'active'), ('builder-1', 'hash-b', 'active')`,
    );
    released.run(
      `insert into messages (id, kind, sender, recipient, conversation, sent_at, state, body)
       values ('msg_3h8j2k5m7n9p1q4r6s8t', 'note', 'coordinator', 'builder-1',
         'msg_3h8j2k5m7n9p1q4r6s8t', '2026-12-11T09:30:12.345Z', 'unread', 'Build it.')`,
    );
    const agents = released.query('select * from agents').all();
    const messages = released.query('select * from messages').all();
    released.close();

    const upgraded = openStore(path, migrations);

    const version = upgraded.query<{ user_version: number }, []>('pragma user_version').get();
    expect(version?.user_version).toBe(migrations.length);
    expect(upgraded.query('select * from agents').all()).toEqual(agents);
    expect(upgraded.query('select * from messages').all()).toEqual(messages);
    expect(upgraded.query('select * from contacts').all()).toEqual([]);
    expect(upgraded.query('select * from scoped_agents').all()).toEqual([]);
    upgraded.close();
  });
});
