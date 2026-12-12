import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentCommandHandler } from '@/messaging/infrastructure/cli/AgentCommandHandler';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { serveStandInDaemon } from '@/shared/tests/integration/standInDaemon';

// A stand-in daemon answers what a later version of the daemon can answer, one fixed answer per
// route; the client is real.
const answers: Record<string, Record<string, unknown>> = {
  'POST /operator/agents/builder-1/remove': {
    name: 'builder-1',
    abandoned: 1,
    already_removed: false,
  },
  'POST /operator/agents/builder-3/remove': {
    name: 'builder-3',
    abandoned: 3,
    already_removed: false,
  },
  'GET /operator/agents': {
    agents: [
      {
        name: 'builder-1',
        status: 'active',
        last_seen_at: '2026-12-11T09:30:12.345Z',
        waiting: true,
      },
      { name: 'coordinator', status: 'removed', waiting: false },
    ],
  },
};

describe('The agent commands', () => {
  let directory: string;
  const server = serveStandInDaemon(async (request) => {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    // Registering answers with a token for the name it was sent.
    if (route === 'POST /operator/agents') {
      const name = String(Object(await request.json()).name);
      return Response.json({ name, token: `token-of-${name}` }, { status: 201 });
    }
    return Response.json(answers[route] ?? {});
  });
  const createCommands = () =>
    new AgentCommandHandler(new DaemonClient(directory, server.port ?? 0, '1.2.3'));

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-commands-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n${server.port}\n`);
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('say how many pending questions a removal abandoned', async () => {
    const commands = createCommands();

    const outputs = [await commands.remove('builder-1'), await commands.remove('builder-3')];

    expect(outputs.map((output) => output.stdout)).toEqual([
      'Removed builder-1 and abandoned 1 pending question.\n',
      'Removed builder-3 and abandoned 3 pending questions.\n',
    ]);
  });

  it('list when each agent was last seen, or never, and whether it is waiting', async () => {
    const commands = createCommands();

    const listed = await commands.list();

    expect(listed).toEqual({
      stdout: [
        'NAME         STATUS   LAST SEEN                 WAITING\n',
        'builder-1    active   2026-12-11T09:30:12.345Z  yes\n',
        'coordinator  removed  never                     no\n',
      ].join(''),
      stderr: '',
    });
  });

  it('add an agent by sending its name, and print its token', async () => {
    const commands = createCommands();

    const added = await commands.add('builder-2');

    expect(added.stdout).toBe('token-of-builder-2\n');
  });
});
