import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import { AgentCommandHandler } from '@/messaging/infrastructure/cli/AgentCommandHandler';
import { HoldCommandHandler } from '@/messaging/infrastructure/cli/HoldCommandHandler';
import { InspectCommandHandler } from '@/messaging/infrastructure/cli/InspectCommandHandler';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

// The operator commands of holds against a daemon whose deliver gate holds what goes to held-*.
describe('The commands of held messages', () => {
  let daemon: InProcessDaemon;
  let lead: Client;
  const client = () => new DaemonClient(daemon.dataDirectory, daemon.port, version);
  const holds = () => new HoldCommandHandler(client());
  const send = async (to: string, kind = 'note', body = 'Ready for review.') =>
    Object(
      (await lead.callTool({ name: 'send', arguments: { to, kind, body } })).structuredContent,
    ) as { id: string; sent_at: string };

  beforeEach(async () => {
    daemon = await startInProcessDaemon(
      undefined,
      undefined,
      hookSetOf([
        { name: 'wait', on: 'deliver', to: 'held-*', decide: 'hold', reason: 'Check it.' },
        {
          name: 'scan',
          on: 'deliver',
          to: 'held-later',
          kind: 'result',
          decide: 'refuse',
          reason: 'Not now.',
        },
        { name: 'review', on: 'deliver', to: 'held-again', decide: 'hold', reason: 'Review it.' },
      ]),
    );
    lead = await connectInProcess(daemon, await daemon.addAgent('lead'));
  });

  afterEach(async () => {
    await lead.close();
    await daemon.stop();
  });

  it('say on stderr that no message is held', async () => {
    expect(await holds().list()).toEqual({ stdout: '', stderr: 'No messages are held.\n' });
  });

  it('list the held messages in a table, oldest first', async () => {
    await daemon.addAgent('held-1');
    const first = await send('held-1');
    const second = await send('held-1', 'question', 'Which parser?');

    const listed = await holds().list();

    expect(listed.stderr).toBe('');
    expect(listed.stdout.split('\n')).toEqual([
      expect.stringMatching(/^ID +SENT AT +FROM +TO +KIND +HOOK +REASON$/),
      expect.stringMatching(
        new RegExp(`^${first.id} +${first.sent_at} +lead +held-1 +note +wait +Check it\\.$`),
      ),
      expect.stringMatching(
        new RegExp(`^${second.id} +${second.sent_at} +lead +held-1 +question +wait +Check it\\.$`),
      ),
      '',
    ]);
  });

  it('list every held message across pages', async () => {
    await daemon.addAgent('held-1');
    const held = [];
    for (const index of Array.from({ length: 101 }, (_, position) => position)) {
      held.push((await send('held-1', 'note', `Held ${index}.`)).id);
    }

    const listed = await holds().list();

    const ids = listed.stdout
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => line.split(' ')[0]);
    expect(ids).toEqual(held);
  });

  it('say a released message was released, and a rejected one rejected', async () => {
    await daemon.addAgent('held-1');
    const released = await send('held-1');
    const rejected = await send('held-1');

    const outputs = [await holds().release(released.id), await holds().reject(rejected.id)];

    expect(outputs).toEqual([
      { stdout: `Released ${released.id}.\n`, stderr: '' },
      { stdout: `Rejected ${rejected.id}.\n`, stderr: '' },
    ]);
  });

  it('name the later hook that held a released message again, with its reason', async () => {
    await daemon.addAgent('held-again');
    const held = await send('held-again');

    const released = await holds().release(held.id);

    expect(released).toEqual({
      stdout: `${held.id} is held again by review: Review it.\n`,
      stderr: '',
    });
  });

  it('name the later hook that rejected a released message, with its reason', async () => {
    await daemon.addAgent('held-later');
    const held = await send('held-later', 'result', 'Done.');

    const released = await holds().release(held.id);

    expect(released).toEqual({ stdout: `${held.id} was rejected by scan: Not now.\n`, stderr: '' });
  });

  it('say how many questions and held messages removing an agent abandoned and rejected', async () => {
    await daemon.addAgent('held-1');
    await daemon.addAgent('held-2');
    await daemon.addAgent('held-3');
    await daemon.addAgent('held-4');
    await send('held-1');
    await send('held-2');
    await send('held-2');
    await send('held-3', 'question', 'One?');
    await send('held-4', 'question', 'One?');
    await send('held-4', 'question', 'Two?');
    const agents = new AgentCommandHandler(client());

    const outputs = [];
    for (const name of ['held-1', 'held-2', 'held-3', 'held-4']) {
      outputs.push((await agents.remove(name)).stdout);
    }

    expect(outputs).toEqual([
      'Removed held-1 and rejected 1 held message.\n',
      'Removed held-2 and rejected 2 held messages.\n',
      'Removed held-3, abandoned 1 pending question and rejected 1 held message.\n',
      'Removed held-4, abandoned 2 pending questions and rejected 2 held messages.\n',
    ]);
  });

  it('show the hook, reason and state of an inspected held message after its state', async () => {
    await daemon.addAgent('held-1');
    const held = await send('held-1');

    const inspected = await new InspectCommandHandler(client()).inspectMessage(held.id);

    expect(inspected.stdout.split('\n').slice(6, 9)).toEqual([
      expect.stringMatching(/^state +held$/),
      expect.stringMatching(/^hook +wait$/),
      expect.stringMatching(/^reason +Check it\.$/),
    ]);
    expect(inspected.stdout.endsWith('\n    Ready for review.\n')).toBe(true);
  });

  it('show the trust mark among the lines, and the sender copy after the body', async () => {
    await daemon.addAgent('held-1');
    const held = await send('held-1');
    daemon.store
      .query(
        "update messages set trust = 'untrusted', body = '[data] Ready.', sender_body = 'Ready.' where id = $id",
      )
      .run({ id: held.id });

    const inspected = await new InspectCommandHandler(client()).inspectMessage(held.id);

    const lines = inspected.stdout.split('\n');
    expect(lines.slice(6, 10)).toEqual([
      expect.stringMatching(/^state +held$/),
      expect.stringMatching(/^hook +wait$/),
      expect.stringMatching(/^reason +Check it\.$/),
      expect.stringMatching(/^trust +untrusted$/),
    ]);
    expect(
      inspected.stdout.endsWith("\n    [data] Ready.\n\nThe sender's copy:\n    Ready.\n"),
    ).toBe(true);
  });
});
