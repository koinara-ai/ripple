import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// Each test has its own daemon, because what the route lists depends on every message sent.
describe('The operator listing every message', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  let builder: Client;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const sendFrom = async (client: Client, to: string, body: string) =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind: 'note', body } }));

  beforeEach(async () => {
    daemon = await startDaemon();
    coordinator = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'coordinator')).stdout.trim(),
      'modern',
    );
    builder = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'builder-1')).stdout.trim(),
      'modern',
    );
    await ripple('agent', 'add', 'builder-2');
  });

  afterEach(async () => {
    await Promise.all([coordinator.close(), builder.close()]);
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('answers every message between any agents in commit order, with bodies', async () => {
    const handover = await sendFrom(coordinator, 'builder-1', 'Build the parser.');
    const between = await sendFrom(builder, 'builder-2', 'Help me.');

    const all = await callOperatorApi(daemon, 'GET', '/operator/messages');

    expect(all).toEqual({
      status: 200,
      body: {
        messages: [
          {
            id: handover.id,
            kind: 'note',
            from: 'coordinator',
            to: 'builder-1',
            conversation: handover.id,
            sent_at: handover.sent_at,
            state: 'unread',
            body: 'Build the parser.',
          },
          {
            id: between.id,
            kind: 'note',
            from: 'builder-1',
            to: 'builder-2',
            conversation: between.id,
            sent_at: between.sent_at,
            state: 'unread',
            body: 'Help me.',
          },
        ],
      },
    });
  });

  it('answers the last messages asked for, oldest first', async () => {
    await sendFrom(coordinator, 'builder-1', 'Build the parser.');
    const between = await sendFrom(builder, 'builder-2', 'Help me.');
    const later = await sendFrom(coordinator, 'builder-2', 'Review it.');

    const last = await callOperatorApi(daemon, 'GET', '/operator/messages?last=2');

    expect(last).toEqual({
      status: 200,
      body: {
        messages: [
          expect.objectContaining({ id: between.id }),
          expect.objectContaining({ id: later.id }),
        ],
      },
    });
  });

  it('answers the messages after a cursor, ignoring an unknown parameter', async () => {
    const handover = await sendFrom(coordinator, 'builder-1', 'Build the parser.');
    const between = await sendFrom(builder, 'builder-2', 'Help me.');

    const after = await callOperatorApi(
      daemon,
      'GET',
      `/operator/messages?cursor=${handover.id}&unknown=1`,
    );

    expect(after).toEqual({
      status: 200,
      body: { messages: [expect.objectContaining({ id: between.id })] },
    });
  });

  it('refuses a bad cursor, a bad last, both together, and a last not written in decimal digits, with 400 naming the argument', async () => {
    const note = await sendFrom(coordinator, 'builder-1', 'Build the parser.');

    const answers = await Promise.all(
      [
        'cursor=msg_0000000000000000000z',
        'last=0',
        `cursor=${note.id}&last=3`,
        'last=ten',
        'last=1e1',
        'last=1.0',
      ].map((query) => callOperatorApi(daemon, 'GET', `/operator/messages?${query}`)),
    );

    expect(answers).toEqual(
      ['cursor', 'last', 'last', 'last', 'last', 'last'].map((argument) => ({
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument }) },
      })),
    );
  });
});
