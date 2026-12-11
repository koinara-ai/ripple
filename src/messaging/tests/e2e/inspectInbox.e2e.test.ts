import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '../../../shared/tests/e2e/daemonProcess';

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
    for (const name of ['builder-1', 'builder-2', 'builder-3']) {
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

  it.todo('refuses an unknown agent with 404 and a malformed cursor with 400');
  it.todo('prints the open messages oldest first under a header, with each question state');
  it.todo('says when an agent has no open messages');
  it.todo('follows next_cursor to the last page');
  it.todo('refuses an agent that does not exist, with exit 1');
});
