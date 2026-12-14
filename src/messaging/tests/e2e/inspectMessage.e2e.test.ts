import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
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

describe('The operator inspecting a message', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  let builder: Client;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const send = async (args: Record<string, unknown>) =>
    successOf(
      await coordinator.callTool({ name: 'send', arguments: { to: 'builder-1', ...args } }),
    );

  beforeAll(async () => {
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

  afterAll(async () => {
    await Promise.all([coordinator.close(), builder.close()]);
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('answers the message route with the message, when it was read and acknowledged, and its key', async () => {
    const question = await send({
      kind: 'question',
      body: 'Which parser?',
      idempotency_key: 'q-1',
    });
    const read = successOf(
      await builder.callTool({ name: 'read', arguments: { ids: [question.id] } }),
    );
    await builder.callTool({ name: 'acknowledge', arguments: { ids: [question.id] } });

    const answer = await callOperatorApi(daemon, 'GET', `/operator/messages/${question.id}`);

    expect(answer).toEqual({
      status: 200,
      body: {
        message: {
          id: question.id,
          kind: 'question',
          from: 'coordinator',
          to: 'builder-1',
          conversation: question.id,
          sent_at: question.sent_at,
          state: 'acknowledged',
          question: { state: 'pending' },
          body: 'Which parser?',
        },
        idempotency_key: 'q-1',
        read_at: expect.any(String),
        acknowledged_at: expect.any(String),
      },
    });
    expect(read).toMatchObject({ messages: [{ state: 'read' }] });
  });

  it('refuses a malformed id with 400 and an id no message has with 404, changing nothing', async () => {
    const note = await send({ kind: 'note', body: 'Build it.' });
    const unknown = 'msg_0000000000000000000z';

    const answers = [
      await callOperatorApi(daemon, 'GET', '/operator/messages/first'),
      await callOperatorApi(daemon, 'GET', `/operator/messages/${unknown}`),
      await callOperatorApi(daemon, 'GET', `/operator/messages/${note.id}`),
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
      { status: 200, body: { message: expect.objectContaining({ id: note.id, state: 'unread' }) } },
    ]);
  });

  it('prints each field that has a value as a line, then a blank line and the body indented, its tab escaped', async () => {
    const question = await send({
      kind: 'question',
      body: 'Which parser?\n\tThe fast one?',
      idempotency_key: 'q-printed',
    });
    await builder.callTool({ name: 'read', arguments: { ids: [question.id] } });
    const { read_at } = Object(
      (await callOperatorApi(daemon, 'GET', `/operator/messages/${question.id}`)).body,
    );

    const inspected = await ripple('inspect', 'message', String(question.id));

    expect(inspected).toEqual({
      stdout: [
        `id               ${question.id}`,
        'kind             question',
        'from             coordinator',
        'to               builder-1',
        `conversation     ${question.id}`,
        `sent at          ${question.sent_at}`,
        'state            read',
        `read at          ${read_at}`,
        'question         pending',
        'idempotency key  q-printed',
        '',
        '    Which parser?',
        '    \\u0009The fast one?',
        '',
      ].join('\n'),
      stderr: '',
      exitCode: 0,
    });
  });

  it('refuses an id that no message has, or that is not shaped like one, with exit 1', async () => {
    const unknown = 'msg_0000000000000000000z';
    const { error } = Object(
      (await callOperatorApi(daemon, 'GET', '/operator/messages/first')).body,
    );

    const inspected = [
      await ripple('inspect', 'message', unknown),
      await ripple('inspect', 'message', 'first'),
    ];

    expect(inspected).toEqual([
      { stdout: '', stderr: `No message has the id ${unknown}.\n`, exitCode: 1 },
      { stdout: '', stderr: `${error.message}\n`, exitCode: 1 },
    ]);
    expect(error.code).toBe('invalid_argument');
  });
});
