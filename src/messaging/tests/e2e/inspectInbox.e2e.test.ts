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

setDefaultTimeout(e2eTimeoutMs);

type Receipt = { id: string; sent_at: string };

describe('The operator inspecting an inbox', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const send = async (to: string, kind: string): Promise<Receipt> => {
    const result = await coordinator.callTool({
      name: 'send',
      arguments: { to, kind, body: `A ${kind} for ${to}.` },
    });
    const { id, sent_at } = Object(result.structuredContent);
    return { id, sent_at };
  };

  beforeAll(async () => {
    daemon = await startDaemon();
    const token = (await ripple('agent', 'add', 'coordinator')).stdout.trim();
    for (const name of [
      'builder-1',
      'builder-2',
      'builder-3',
      'listed',
      'idle',
      'busy',
      'leaving',
    ]) {
      await ripple('agent', 'add', name);
    }
    coordinator = await connectAgent(daemon, token, 'modern');
  });

  afterAll(async () => {
    await coordinator.close();
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('answers the inbox route with the agent and its open messages, as the inbox tool does', async () => {
    const note = await send('builder-1', 'note');

    const answer = await callOperatorApi(daemon, 'GET', '/operator/agents/builder-1/inbox');

    expect(answer).toEqual({
      status: 200,
      body: {
        agent: 'builder-1',
        messages: [
          {
            id: note.id,
            kind: 'note',
            from: 'coordinator',
            to: 'builder-1',
            conversation: note.id,
            sent_at: note.sent_at,
            state: 'unread',
          },
        ],
        open: 1,
      },
    });
  });

  it('refuses an unknown agent with 404 and a malformed or foreign cursor with 400', async () => {
    const elsewhere = await send('builder-2', 'note');
    const paths = [
      '/operator/agents/nobody/inbox',
      '/operator/agents/builder-1/inbox?cursor=page-2',
      `/operator/agents/builder-3/inbox?cursor=${elsewhere.id}`,
    ];

    const answers = await Promise.all(paths.map((path) => callOperatorApi(daemon, 'GET', path)));

    expect(answers).toEqual([
      {
        status: 404,
        body: {
          error: {
            code: 'agent_unknown',
            message: 'No agent is named "nobody". ripple agent list shows the agents.',
          },
        },
      },
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }) },
      },
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }) },
      },
    ]);
  });

  it('prints the open messages oldest first under a header, with each question state', async () => {
    const note = await send('listed', 'note');
    const question = await send('listed', 'question');

    const inspected = await ripple('inspect', 'inbox', 'listed');

    expect(inspected).toEqual({
      stdout: [
        `ID                        SENT AT                   FROM         KIND      STATE   CONVERSATION              QUESTION`,
        `${note.id}  ${note.sent_at}  coordinator  note      unread  ${note.id}`,
        `${question.id}  ${question.sent_at}  coordinator  question  unread  ${question.id}  pending`,
        '',
      ].join('\n'),
      stderr: '',
      exitCode: 0,
    });
  });

  it('prints the inbox of a removed agent, whose messages removal keeps', async () => {
    const kept = await send('leaving', 'note');
    await ripple('agent', 'remove', 'leaving');

    const inspected = await ripple('inspect', 'inbox', 'leaving');

    expect(inspected.exitCode).toBe(0);
    expect(inspected.stdout.split('\n')[1]?.startsWith(kept.id)).toBe(true);
  });

  it('says when an agent has no open messages, printing nothing on stdout', async () => {
    const inspected = await ripple('inspect', 'inbox', 'idle');

    expect(inspected).toEqual({ stdout: '', stderr: 'idle has no open messages.\n', exitCode: 0 });
  });

  it('refuses an agent that does not exist, with exit 1', async () => {
    const inspected = await ripple('inspect', 'inbox', 'nobody');

    expect(inspected).toEqual({
      stdout: '',
      stderr: 'No agent is named "nobody". ripple agent list shows the agents.\n',
      exitCode: 1,
    });
  });

  it('follows next_cursor to the last page', async () => {
    // Two senders, so neither pair passes loop-guard's 60 messages (ADR 0025).
    const second = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'second-sender')).stdout.trim(),
      'modern',
    );
    const sent: Receipt[] = [];
    for (let count = 0; count < 101; count += 1) {
      if (count % 2 === 0) {
        sent.push(await send('busy', 'note'));
      } else {
        const result = await second.callTool({
          name: 'send',
          arguments: { to: 'busy', kind: 'note', body: 'A note for busy.' },
        });
        const { id, sent_at } = Object(result.structuredContent);
        sent.push({ id, sent_at });
      }
    }
    await second.close();

    const inspected = await ripple('inspect', 'inbox', 'busy');

    const ids = inspected.stdout
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => line.split(' ')[0]);
    expect(ids).toEqual(sent.map((receipt) => receipt.id));
  });
});
