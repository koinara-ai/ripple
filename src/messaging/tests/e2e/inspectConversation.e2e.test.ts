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

describe('The operator inspecting a conversation', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  let builder: Client;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const handOver = async (body: string) =>
    successOf(
      await coordinator.callTool({
        name: 'send',
        arguments: { to: 'builder-1', kind: 'note', body },
      }),
    );
  const replyTo = async (message: string, body: string) =>
    successOf(
      await builder.callTool({ name: 'reply', arguments: { message, kind: 'question', body } }),
    );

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
  });

  afterEach(async () => {
    await Promise.all([coordinator.close(), builder.close()]);
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('answers the conversation route named by a reply with every message of it, oldest first, with bodies', async () => {
    const handover = await handOver('Build the parser.');
    await handOver('Another conversation.');
    const question = await replyTo(String(handover.id), 'Which grammar?');

    const answer = await callOperatorApi(daemon, 'GET', `/operator/conversations/${question.id}`);

    expect(answer).toEqual({
      status: 200,
      body: {
        conversation: handover.id,
        messages: [
          {
            id: handover.id,
            kind: 'note',
            from: 'coordinator',
            to: 'builder-1',
            conversation: handover.id,
            sent_at: handover.sent_at,
            state: 'acknowledged',
            body: 'Build the parser.',
          },
          {
            id: question.id,
            kind: 'question',
            from: 'builder-1',
            to: 'coordinator',
            conversation: handover.id,
            reply_to: handover.id,
            sent_at: question.sent_at,
            state: 'unread',
            question: { state: 'pending' },
            body: 'Which grammar?',
          },
        ],
      },
    });
  });

  it('refuses a malformed id with 400, an id no message has with 404, and a cursor from another conversation with 400', async () => {
    const handover = await handOver('Build the lexer.');
    const elsewhere = await handOver('Unrelated.');
    const unknown = 'msg_0000000000000000000z';

    const answers = [
      await callOperatorApi(daemon, 'GET', '/operator/conversations/first'),
      await callOperatorApi(daemon, 'GET', `/operator/conversations/${unknown}`),
      await callOperatorApi(
        daemon,
        'GET',
        `/operator/conversations/${handover.id}?cursor=${elsewhere.id}`,
      ),
    ];

    expect(answers).toEqual([
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'id' }) },
      },
      {
        status: 404,
        body: {
          error: {
            code: 'message_unknown',
            message: `No message has the id ${unknown}.`,
            id: unknown,
          },
        },
      },
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }) },
      },
    ]);
  });

  it('prints the whole conversation named by a reply, one entry per message with its body indented', async () => {
    const handover = await handOver('Build the parser.\nThe fast one.');
    const question = await replyTo(String(handover.id), 'Which grammar?');

    const inspected = await ripple('inspect', 'conversation', String(question.id));

    expect(inspected).toEqual({
      stdout: [
        `${handover.sent_at}  ${handover.id}  note  coordinator -> builder-1  conversation ${handover.id}`,
        '    Build the parser.',
        '    The fast one.',
        '',
        `${question.sent_at}  ${question.id}  question  builder-1 -> coordinator  conversation ${handover.id}`,
        '    Which grammar?',
        '',
        '',
      ].join('\n'),
      stderr: '',
      exitCode: 0,
    });
  });

  it('refuses an id no message has or a malformed one with exit 1, and a missing or extra operand with exit 2', async () => {
    const unknown = 'msg_0000000000000000000z';
    const { error } = Object(
      (await callOperatorApi(daemon, 'GET', '/operator/conversations/first')).body,
    );

    const inspected = [
      await ripple('inspect', 'conversation', unknown),
      await ripple('inspect', 'conversation', 'first'),
      await ripple('inspect', 'conversation'),
      await ripple('inspect', 'conversation', unknown, 'extra'),
    ];

    expect(inspected).toEqual([
      { stdout: '', stderr: `No message has the id ${unknown}.\n`, exitCode: 1 },
      { stdout: '', stderr: `${error.message}\n`, exitCode: 1 },
      { stdout: '', stderr: 'usage: ripple inspect conversation <id>\n', exitCode: 2 },
      { stdout: '', stderr: 'usage: ripple inspect conversation <id>\n', exitCode: 2 },
    ]);
    expect(error.code).toBe('invalid_argument');
  });
});
