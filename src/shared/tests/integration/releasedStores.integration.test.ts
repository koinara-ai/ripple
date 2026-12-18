import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { successOf } from '@/messaging/tests/e2e/toolCalls';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { Factory } from '@/shared/infrastructure/factory';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

// Issue #502, a 1.0 gate: a store each 0.x release wrote with its own binary opens in this code,
// which reads it through the tools and writes to it, losing nothing. The fixtures and how they
// were written are in src/shared/tests/fixtures/stores/.
const releases = ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.6.0', '0.6.1', '0.7.0', '0.8.0'];
// Group sends came in 0.3.0, contacts and hooks in 0.7.0.
const since = (release: string, first: string) => Bun.semver.order(release, first) >= 0;

// Every row of every table, by table, in rowid order.
const rowsOf = (store: Database): Record<string, Record<string, unknown>[]> =>
  Object.fromEntries(
    store
      .query<{ name: string }, []>(
        "select name from sqlite_master where type = 'table' and name not like 'sqlite_%'",
      )
      .all()
      .map(({ name }) => [
        name,
        store.query<Record<string, unknown>, []>(`select * from ${name}`).all(),
      ]),
  );

type Entry = { id: string; to: string; conversation: string; question?: unknown; body?: string };
type Listed = Entry & { state: string };

const entries = (result: Record<string, unknown>, list: string): Listed[] =>
  result[list] as Listed[];

describe.each(releases)('A store written by ripple %s', (release) => {
  let directory: string;
  let daemon: InProcessDaemon;
  let operator: DaemonClient;
  let coordinator: Client;
  let builder: Client;
  // What the store held before it opened, and what this code read from it before any write.
  let stored: Record<string, Record<string, unknown>[]>;
  let migrated: Record<string, Record<string, unknown>[]>;
  let open: Listed[];
  let bodies: Listed[];
  let asked: Listed[];
  let abandoned: Listed[];

  const call = async (agent: Client, name: string, args: Record<string, unknown> = {}) =>
    successOf(await agent.callTool({ name, arguments: args }));

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-released-store-'));
    const path = join(directory, 'ripple.db');
    await copyFile(join(import.meta.dir, '../fixtures/stores', `v${release}`, 'ripple.db'), path);
    const fixture = new Database(path);
    stored = rowsOf(fixture);
    fixture.close();
    daemon = await startInProcessDaemon(undefined, undefined, Factory.defaultHooks(), path);
    migrated = rowsOf(daemon.store);
    operator = new DaemonClient(daemon.dataDirectory, daemon.port, version);
    // The fixture keeps no token, only hashes: a rotation through the operator gives new ones.
    coordinator = await connectInProcess(daemon, await operator.rotateAgent('coordinator'));
    builder = await connectInProcess(daemon, await operator.rotateAgent('builder-1'));
    open = entries(await call(builder, 'inbox'), 'messages');
    bodies = entries(await call(builder, 'read', { ids: open.map(({ id }) => id) }), 'messages');
    asked = entries(await call(coordinator, 'questions'), 'asked');
    abandoned = entries(await call(builder, 'wait', { timeout_seconds: 0 }), 'abandoned');
  });

  afterEach(async () => {
    await coordinator.close();
    await builder.close();
    await daemon.stop();
    await rm(directory, { recursive: true, force: true });
  });

  it('migrates to the current schema, keeping every value of every row it had', () => {
    const version = daemon.store.query<{ user_version: number }, []>('pragma user_version').get();
    expect(version?.user_version).toBe(migrations.length);
    // A later migration only adds columns and tables, so each stored row keeps every value.
    for (const [table, rows] of Object.entries(stored)) {
      expect(migrated[table]).toEqual(rows.map((row) => expect.objectContaining(row)));
    }
  });

  it('lists its agents with their status', async () => {
    const agents = await operator.listAgents();
    expect(agents.map(({ name, status }) => [name, status])).toEqual([
      ['builder-1', 'active'],
      ['builder-2', 'active'],
      ['coordinator', 'active'],
      ['gone-1', 'removed'],
      ...(since(release, '0.7.0') ? [['partner-1', 'active']] : []),
    ]);
  });

  it("reads an agent's open messages in their stored states, with their bodies", () => {
    const group = since(release, '0.3.0');
    expect(open.map(({ state }) => state)).toEqual([
      'unread',
      'read',
      'unread',
      ...(group ? ['unread'] : []),
    ]);
    expect(bodies.map(({ body }) => body)).toEqual([
      'Unread note.',
      'Read note.',
      'Result in the thread.',
      ...(group ? ['Group note.'] : []),
    ]);
  });

  it('keeps pending and abandoned questions', () => {
    expect(asked.map(({ to, question }) => [to, question])).toEqual([
      ['builder-2', { state: 'pending' }],
    ]);
    expect(abandoned.map(({ to, question }) => [to, question])).toEqual([
      ['gone-1', { state: 'abandoned', cause: 'removed', removed: 'gone-1' }],
    ]);
  });

  it('takes a new message, and a reply in a stored conversation', async () => {
    const [first] = open;
    const sent = await call(coordinator, 'send', {
      to: 'builder-1',
      kind: 'note',
      body: 'After the upgrade.',
    });
    const reply = await call(builder, 'reply', {
      message: first?.id,
      kind: 'note',
      body: 'Seen after the upgrade.',
    });
    const after = entries(await call(builder, 'inbox'), 'messages');
    expect(after.map(({ id }) => id)).toContain(String(sent.id));
    expect(reply.conversation).toBe(first?.conversation);
  });

  it.if(since(release, '0.7.0'))(
    'keeps its held message, which the operator releases',
    async () => {
      const held = await operator.listHolds();
      expect(held.map(({ kind, from, to }) => [kind, from, to])).toEqual([
        ['result', 'builder-1', 'coordinator'],
      ]);
      expect(await operator.releaseHold(String(held[0]?.id))).toMatchObject({ state: 'unread' });
    },
  );

  it.if(since(release, '0.7.0'))("keeps an agent's contacts", async () => {
    expect(await operator.showContacts('builder-2')).toMatchObject({ contacts: ['partner-1'] });
  });
});
