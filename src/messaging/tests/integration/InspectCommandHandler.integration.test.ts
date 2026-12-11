import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';
import { InspectCommandHandler } from '../../infrastructure/cli/InspectCommandHandler';

// A stand-in daemon answers question states that later slices produce; the client is real.
describe('The inspect commands', () => {
  let directory: string;
  const summary = (id: string, question: Record<string, string>) => ({
    id,
    kind: 'question',
    from: 'builder-1',
    to: 'coordinator',
    conversation: id,
    sent_at: '2026-12-11T09:30:12.345Z',
    state: 'read',
    question,
  });
  const inspectedReply = {
    message: {
      ...summary('msg_0000000000000000000d', {
        state: 'answered',
        answer: 'msg_0000000000000000000e',
      }),
      conversation: 'msg_0000000000000000000a',
      reply_to: 'msg_0000000000000000000a',
      state: 'acknowledged',
      body: 'Which one?',
    },
    acknowledged_at: '2026-12-11T09:40:00.000Z',
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith('/operator/messages/')) {
        return pathname === '/operator/messages/msg_0000000000000000000d'
          ? Response.json(inspectedReply)
          : new Response(null, { status: 404 });
      }
      return Response.json({
        agent: 'coordinator',
        messages: [
          summary('msg_0000000000000000000a', {
            state: 'answered',
            answer: 'msg_0000000000000000000b',
          }),
          summary('msg_0000000000000000000c', { state: 'abandoned', cause: 'withdrawn' }),
        ],
        open: 2,
      });
    },
  });

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-inspect-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n`);
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('show an answered question with its answer, and an abandoned one as abandoned', async () => {
    const commands = new InspectCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
    );

    const output = await commands.inspectInbox('coordinator');

    expect(output.stdout.split('\n').map((line) => line.split('  ').at(-1))).toEqual([
      'QUESTION',
      'answered by msg_0000000000000000000b',
      'abandoned',
      '',
    ]);
  });

  it('show a reply with the message it replies to, its answer and when it was acknowledged', async () => {
    const commands = new InspectCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
    );

    const output = await commands.inspectMessage('msg_0000000000000000000d');

    expect(output).toEqual({
      stdout: [
        'id               msg_0000000000000000000d',
        'kind             question',
        'from             builder-1',
        'to               coordinator',
        'conversation     msg_0000000000000000000a',
        'reply to         msg_0000000000000000000a',
        'sent at          2026-12-11T09:30:12.345Z',
        'state            acknowledged',
        'acknowledged at  2026-12-11T09:40:00.000Z',
        'question         answered by msg_0000000000000000000e',
        '',
        'Which one?',
        '',
      ].join('\n'),
      stderr: '',
    });
  });
});
