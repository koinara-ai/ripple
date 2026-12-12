import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InspectCommandHandler } from '@/messaging/infrastructure/cli/InspectCommandHandler';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';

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
  const firstMessage = {
    id: 'msg_0000000000000000000a',
    kind: 'note',
    from: 'coordinator',
    to: 'builder-1',
    conversation: 'msg_0000000000000000000a',
    sent_at: '2026-12-11T09:30:00.000Z',
    state: 'acknowledged',
    body: 'Build the parser.\n\nThe fast one.',
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === '/operator/conversations/msg_0000000000000000000d') {
        return Response.json(
          searchParams.get('cursor') === 'msg_0000000000000000000a'
            ? { conversation: 'msg_0000000000000000000a', messages: [inspectedReply.message] }
            : {
                conversation: 'msg_0000000000000000000a',
                messages: [firstMessage],
                next_cursor: 'msg_0000000000000000000a',
              },
        );
      }
      // The search finds the first message by its words only.
      if (pathname === '/operator/agents/coordinator/search') {
        return Response.json({
          messages: searchParams.get('text') === 'parser' ? [firstMessage] : [],
        });
      }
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
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n${server.port}\n`);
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

  it('show a whole conversation, page after page, one entry per message with its body indented', async () => {
    const commands = new InspectCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
    );

    const output = await commands.inspectConversation('msg_0000000000000000000d');

    expect(output).toEqual({
      stdout: [
        '2026-12-11T09:30:00.000Z  msg_0000000000000000000a  note  coordinator -> builder-1  conversation msg_0000000000000000000a',
        '    Build the parser.',
        '',
        '    The fast one.',
        '',
        '2026-12-11T09:30:12.345Z  msg_0000000000000000000d  question  builder-1 -> coordinator  conversation msg_0000000000000000000a',
        '    Which one?',
        '',
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('search with the criteria they are given', async () => {
    const commands = new InspectCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
    );

    const output = await commands.inspectSearch('coordinator', [['text', 'parser']]);

    expect(output.stdout.split('\n').map((line) => line.split('  ')[0])).toEqual([
      'ID',
      'msg_0000000000000000000a',
      '',
    ]);
  });
});
