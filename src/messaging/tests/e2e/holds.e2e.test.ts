import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

const loopGuardReason =
  'These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.';

// Pairs of agents that answer each other past loop-guard's rate, on a real daemon with its default
// hooks, through the MCP SDK client and the CLI. Tests run in any order, so the one that loops
// leaves nothing held. Connections: about 65 for the loop's MCP calls, a few more for the journey,
// and one CLI process per command.
describe('A loop held by loop-guard and decided by the operator', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const connect = async (name: string) =>
    connectAgent(daemon, (await ripple('agent', 'add', name)).stdout.trim(), 'modern');
  const send = async (from: Client, to: string, body: string) =>
    successOf(await from.callTool({ name: 'send', arguments: { to, kind: 'note', body } }));
  const waitNow = async (agent: Client) =>
    successOf(await agent.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } }));
  // Two agents exchange 60 messages, and the second reads everything it got.
  const loop = async (first: string, second: string) => {
    const [one, two] = [await connect(first), await connect(second)];
    for (const index of Array.from({ length: 30 }, (_, position) => position)) {
      await send(one, second, `${first} ${index}.`);
      await send(two, first, `${second} ${index}.`);
    }
    let unreadLeft = 1;
    for (let reads = 0; unreadLeft > 0 && reads < 10; reads += 1) {
      unreadLeft = Number(
        successOf(await two.callTool({ name: 'read', arguments: {} })).unread_left,
      );
    }
    expect(unreadLeft).toBe(0);
    return { one, two };
  };

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  // One loop for the whole journey: each loop costs about 65 connections (#412).
  it('holds the 61st message, shows it to the operator, delivers it once released, and rejects the next', async () => {
    const { one: lead, two: builder } = await loop('lead', 'builder');
    const bystander = await connect('bystander');

    const { id } = await send(lead, 'builder', 'The 61st.');
    const unknown = refusalOf(await builder.callTool({ name: 'read', arguments: { ids: [id] } }));
    const own = successOf(await lead.callTool({ name: 'read', arguments: { ids: [id] } }));
    const told = await waitNow(lead);
    const listed = await ripple('hold', 'list');
    const released = await ripple('hold', 'release', String(id));
    const news = await waitNow(builder);
    const next = await send(lead, 'builder', 'The 62nd.');
    const delivered = await send(bystander, 'lead', 'Not held: another pair.');
    const refused = await ripple('hold', 'release', String(delivered.id));
    const recovery = await ripple('hold', 'list');
    const rejected = await ripple('hold', 'reject', String(next.id));

    await Promise.all([lead.close(), builder.close(), bystander.close()]);
    expect(unknown).toMatchObject({ code: 'message_unknown' });
    expect(own.messages).toEqual([expect.objectContaining({ id, state: 'held' })]);
    expect(told.held).toEqual([
      expect.objectContaining({ id, state: 'held', hook: 'loop-guard', reason: loopGuardReason }),
    ]);
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toMatch(
      new RegExp(`\\n${id} +\\S+ +lead +builder +note +loop-guard +These two agents`),
    );
    expect(released).toEqual({ stdout: `Released ${id}.\n`, stderr: '', exitCode: 0 });
    expect(news.messages).toEqual([
      expect.objectContaining({ id, state: 'read', body: 'The 61st.' }),
    ]);
    expect(refused).toEqual({
      stdout: '',
      stderr: `${delivered.id} is not held. ripple hold list shows the held messages.\n`,
      exitCode: 1,
    });
    expect(recovery.exitCode).toBe(0);
    expect(recovery.stdout).toContain(String(next.id));
    expect(rejected).toEqual({ stdout: `Rejected ${next.id}.\n`, stderr: '', exitCode: 0 });
  });

  it.each([
    [
      ['hold'],
      'usage: ripple hold list\n       ripple hold release <id>\n       ripple hold reject <id>\n',
    ],
    [['hold', 'list', 'extra'], 'usage: ripple hold list\n'],
    [['hold', 'release'], 'usage: ripple hold release <id>\n'],
    [['hold', 'reject', 'one', 'two'], 'usage: ripple hold reject <id>\n'],
    [['hook'], 'usage: ripple hook list\n'],
    [['hook', 'list', 'extra'], 'usage: ripple hook list\n'],
  ])('refuses ripple %p as a usage error', async (args, stderr) => {
    expect(await ripple(...args)).toEqual({ stdout: '', stderr, exitCode: 2 });
  });
});

describe('A daemon that holds nothing', () => {
  let daemon: RunningDaemon;

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('says on stderr that no message is held', async () => {
    const listed = await runRipple(['hold', 'list'], operatorEnvironment(daemon));

    expect(listed).toEqual({ stdout: '', stderr: 'No messages are held.\n', exitCode: 0 });
  });

  it('lists the default loop-guard as the one hook it runs', async () => {
    const listed = await runRipple(['hook', 'list'], operatorEnvironment(daemon));

    expect(listed).toEqual({
      stdout: [
        'NAME        ON       FROM  TO  KIND  ACTION              TELL SENDER  DEFAULT  REASON',
        'loop-guard  deliver  *     *   *     hold at 60 in 600s  yes          yes      These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.',
        '',
      ].join('\n'),
      stderr: '',
      exitCode: 0,
    });
  });
});

// A deliver hook holds every message to the reviewer; the operator drops the pair before releasing.
describe('A held message whose pair the operator dropped', () => {
  let daemon: RunningDaemon;
  let folder: string;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-hold-reach-'));
    const configuration = join(folder, 'ripple.toml');
    await writeFile(
      configuration,
      'version = 1\n[[hook]]\nname = "review"\non = "deliver"\nto = "reviewer"\ndecide = "hold"\nreason = "Look first."\n',
    );
    daemon = await startDaemon(undefined, {
      args: ['--config', configuration],
      environment: { HOME: folder },
      cwd: folder,
    });
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
    await rm(folder, { recursive: true, force: true });
  });

  it('refuses the release, keeps the message held, and lets the operator reject it', async () => {
    const lead = connectAgent(
      daemon,
      (await ripple('agent', 'add', 'lead')).stdout.trim(),
      'modern',
    );
    await ripple('agent', 'add', 'reviewer');
    await ripple('agent', 'add', 'builder');
    await ripple('agent', 'contacts', 'set', 'lead', 'reviewer', 'builder');
    const sender = await lead;
    const { id } = successOf(
      await sender.callTool({
        name: 'send',
        arguments: { to: 'reviewer', kind: 'note', body: 'Ready for review.' },
      }),
    );
    await ripple('agent', 'contacts', 'set', 'lead', 'builder');

    const released = await ripple('hold', 'release', String(id));
    const listed = await ripple('hold', 'list');
    const rejected = await ripple('hold', 'reject', String(id));

    await sender.close();
    expect(released).toEqual({
      stdout: '',
      stderr:
        'lead can no longer send to "reviewer": the message stays held. Reject it with ripple hold reject.\n',
      exitCode: 1,
    });
    expect(listed.stdout).toContain(String(id));
    expect(rejected.exitCode).toBe(0);
  });
});
