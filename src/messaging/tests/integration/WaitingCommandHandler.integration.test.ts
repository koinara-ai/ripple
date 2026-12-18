import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import { WaitingCommandHandler } from '@/messaging/infrastructure/cli/WaitingCommandHandler';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

// `ripple waiting` against a daemon whose deliver gate holds what goes to held-1.
describe('The command of what waits', () => {
  let daemon: InProcessDaemon;
  let lead: Client;
  const waiting = (now = new Date()) =>
    new WaitingCommandHandler(
      new DaemonClient(daemon.dataDirectory, daemon.port, version),
      new FixedClock(now),
    );

  const send = async (to: string, kind: string) =>
    Object(
      (await lead.callTool({ name: 'send', arguments: { to, kind, body: 'Which parser?' } }))
        .structuredContent,
    ) as { id: string; sent_at: string };

  beforeEach(async () => {
    daemon = await startInProcessDaemon(
      undefined,
      undefined,
      hookSetOf([
        { name: 'wait', on: 'deliver', to: 'held-1', decide: 'hold', reason: 'Check it.' },
      ]),
    );
    lead = await connectInProcess(daemon, await daemon.addAgent('lead'));
  });

  afterEach(async () => {
    await lead.close();
    await daemon.stop();
  });

  it('says on stderr that nothing waits', async () => {
    expect(await waiting().list()).toEqual({ stdout: '', stderr: 'Nothing is waiting.\n' });
  });

  it('lists held messages and pending questions in a table, oldest first, with their age', async () => {
    await daemon.addAgent('builder');
    await daemon.addAgent('held-1');
    const asked = await send('builder', 'question');
    const held = await send('held-1', 'note');

    const listed = await waiting(new Date(Date.parse(asked.sent_at) + 90_000)).list();

    expect(listed.stderr).toBe('');
    expect(listed.stdout.split('\n')).toEqual([
      expect.stringMatching(/^AGE +WAITS FOR +ID +FROM +TO +KIND +HOOK +REASON$/),
      expect.stringMatching(new RegExp(`^1m +answer +${asked.id} +lead +builder +question$`)),
      expect.stringMatching(
        new RegExp(`^1m +release +${held.id} +lead +held-1 +note +wait +Check it\\.$`),
      ),
      '',
    ]);
  });

  it('prints the same list as JSON, with each age in seconds', async () => {
    await daemon.addAgent('builder');
    await daemon.addAgent('held-1');
    const asked = await send('builder', 'question');
    const held = await send('held-1', 'note');
    const now = Date.parse(asked.sent_at) + 90_000;

    const listed = await waiting(new Date(now)).listAsJson();

    expect(listed.stderr).toBe('');
    expect(JSON.parse(listed.stdout)).toEqual({
      waiting: [
        {
          id: asked.id,
          waits_for: 'answer',
          kind: 'question',
          from: 'lead',
          to: 'builder',
          conversation: asked.id,
          sent_at: asked.sent_at,
          age_seconds: 90,
        },
        {
          id: held.id,
          waits_for: 'release',
          kind: 'note',
          from: 'lead',
          to: 'held-1',
          conversation: held.id,
          sent_at: held.sent_at,
          age_seconds: Math.floor((now - Date.parse(held.sent_at)) / 1000),
          hook: 'wait',
          reason: 'Check it.',
        },
      ],
    });
  });

  it('prints an empty JSON list when nothing waits', async () => {
    expect(await waiting().listAsJson()).toEqual({ stdout: '{"waiting":[]}\n', stderr: '' });
  });
});
