import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { Maybe } from '@/shared/domain/Maybe';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from './inProcessDaemon';

// A daemon whose deliver gate holds every message (ADR 0025), with one sender connected.
describe('The daemon client on the operator routes of holds', () => {
  let daemon: InProcessDaemon;
  let sender: Client;
  const client = () => new DaemonClient(daemon.dataDirectory, daemon.port, version);
  const send = async (body: string): Promise<string> => {
    const result = await sender.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body },
    });
    return (Object(result.structuredContent) as { id: string }).id;
  };

  beforeEach(async () => {
    daemon = await startInProcessDaemon(
      undefined,
      undefined,
      hookSetOf([
        { name: 'loop-guard', off: true },
        { name: 'wait', on: 'deliver', decide: 'hold', reason: 'Check it.' },
        { name: 'review', on: 'deliver', to: 'reviewer', decide: 'hold', reason: 'Review it.' },
      ]),
    );
    await daemon.addAgent('builder');
    sender = await connectInProcess(daemon, await daemon.addAgent('lead'));
  });

  afterEach(async () => {
    await sender.close();
    await daemon.stop();
  });

  it('lists every held message across pages, oldest first, with its hook and reason', async () => {
    const held = [];
    for (const index of Array.from({ length: 101 }, (_, position) => position)) {
      held.push(await send(`Held ${index}.`));
    }

    const listed = await client().listHolds();

    expect(listed.map(({ id }) => id)).toEqual(held);
    expect(listed[0]).toMatchObject({
      from: 'lead',
      to: 'builder',
      state: 'held',
      hook: 'wait',
      reason: 'Check it.',
    });
  });

  it('releases a held message, and refuses to release it again', async () => {
    const held = await send('Release me.');

    const released = await client().releaseHold(held);
    const again = client().releaseHold(held);

    expect(released).toEqual({ state: 'unread', hook: Maybe.none(), reason: Maybe.none() });
    await expect(again).rejects.toMatchObject({
      exitCode: 1,
      message: `${held} is not held. ripple hold list shows the held messages.`,
    });
  });

  it('reads a release that a later hook held again, with its hook and reason', async () => {
    await daemon.addAgent('reviewer');
    const result = await sender.callTool({
      name: 'send',
      arguments: { to: 'reviewer', kind: 'note', body: 'Review me.' },
    });
    const held = (Object(result.structuredContent) as { id: string }).id;

    const released = await client().releaseHold(held);

    expect(released).toEqual({
      state: 'held',
      hook: Maybe.some('review'),
      reason: Maybe.some('Review it.'),
    });
  });

  it('rejects a held message', async () => {
    const held = await send('Reject me.');

    await client().rejectHold(held);

    expect((await client().listHolds()).map(({ id }) => id)).not.toContain(held);
  });

  it("refuses a decision on an unknown message with the daemon's message", async () => {
    const deciding = client().rejectHold('msg_00000000000000000000');

    await expect(deciding).rejects.toMatchObject({
      exitCode: 1,
      message: 'No message has the id msg_00000000000000000000.',
    });
  });

  it('asks one page for exactly 100 held messages, and answers an unknown cursor with invalid_argument', async () => {
    for (const index of Array.from({ length: 100 }, (_, position) => position)) {
      await send(`Held ${index}.`);
    }
    const [token = ''] = (
      await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8')
    ).split('\n');
    const holds = (query: string) =>
      daemon.fetch(`http://127.0.0.1:${daemon.port}/operator/holds${query}`, {
        headers: { authorization: `Bearer ${token}`, 'ripple-version': version },
      });

    const page = (await (await holds('')).json()) as { messages: unknown[] };
    const unknown = await holds('?cursor=msg_00000000000000000000');

    expect(page.messages).toHaveLength(100);
    expect(page).not.toHaveProperty('next_cursor');
    const released = page.messages[0] as { id: string };
    await client().releaseHold(released.id);
    const afterReleased = (await (await holds(`?cursor=${released.id}`)).json()) as {
      messages: { id: string }[];
    };
    expect(afterReleased.messages).toHaveLength(99);
    expect(afterReleased.messages[0]?.id).toBe((page.messages[1] as { id: string }).id);
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: object }).error).toMatchObject({
      code: 'invalid_argument',
      argument: 'cursor',
    });
  });
});
