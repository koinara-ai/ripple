import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  connectAgent,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '../../../shared/tests/e2e/daemonProcess';

// What /mcp answers a token before any tool runs.
const mcpAnswerTo = async (daemon: RunningDaemon, token: string) => {
  const response = await fetch(daemon.mcpUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: '{}',
  });
  return { status: response.status, body: await response.json() };
};

describe('The operator managing agents', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('rotates a token: prints the new one alone, which works, and refuses the old one at once', async () => {
    const oldToken = (await ripple('agent', 'add', 'rotated')).stdout.trim();

    const rotated = await ripple('agent', 'rotate', 'rotated');

    expect(rotated.exitCode).toBe(0);
    expect(rotated.stdout).toMatch(/^rpl_[A-Za-z0-9_-]{43}\n$/);
    expect(rotated.stderr).toBe(
      "Rotated the token of rotated. The old token stopped working: put the new one in the agent's MCP configuration and reconnect it.\n",
    );
    expect(await mcpAnswerTo(daemon, oldToken)).toMatchObject({
      status: 401,
      body: { error: { data: { code: 'token_invalid' } } },
    });
    const client = await connectAgent(daemon, rotated.stdout.trim(), 'modern');
    const result = await client.callTool({ name: 'agents', arguments: {} });
    expect(result.structuredContent).toMatchObject({ you: 'rotated' });
    await client.close();
  });

  it('removes an agent: revokes its token, shows it removed, and never reissues its name', async () => {
    const leavingToken = (await ripple('agent', 'add', 'leaving')).stdout.trim();
    const watcherToken = (await ripple('agent', 'add', 'watcher')).stdout.trim();

    const removed = await ripple('agent', 'remove', 'leaving');

    expect(removed).toEqual({ stdout: 'Removed leaving.\n', stderr: '', exitCode: 0 });
    expect(await mcpAnswerTo(daemon, leavingToken)).toMatchObject({
      status: 401,
      body: { error: { data: { code: 'token_invalid' } } },
    });
    for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
      const client = await connectAgent(daemon, watcherToken, era);
      const result = await client.callTool({ name: 'agents', arguments: {} });
      expect(result.structuredContent).toMatchObject({
        agents: expect.arrayContaining([{ name: 'leaving', status: 'removed' }]),
      });
      await client.close();
    }
    expect((await ripple('agent', 'list')).stdout).toMatch(/^leaving +removed$/m);
    expect(await ripple('agent', 'add', 'leaving')).toEqual({
      stdout: '',
      stderr:
        'The name "leaving" is taken. Names are never reissued, even after removal: choose another.\n',
      exitCode: 1,
    });
  });

  it('says an agent was already removed, and refuses it a new token with exit 1', async () => {
    await ripple('agent', 'add', 'gone');
    await ripple('agent', 'remove', 'gone');

    const [removedAgain, rotated] = [
      await ripple('agent', 'remove', 'gone'),
      await ripple('agent', 'rotate', 'gone'),
    ];

    expect(removedAgain).toEqual({
      stdout: 'gone was already removed.\n',
      stderr: '',
      exitCode: 0,
    });
    expect(rotated).toEqual({
      stdout: '',
      stderr:
        'gone was removed, so it cannot get a new token. Register a new name with ripple agent add.\n',
      exitCode: 1,
    });
  });

  it('refuses to rotate or remove an agent that does not exist, with exit 1', async () => {
    const commands = [
      ['agent', 'rotate', 'nobody'],
      ['agent', 'remove', 'nobody'],
    ];

    const results = await Promise.all(commands.map((args) => ripple(...args)));

    const refusal = {
      stdout: '',
      stderr: 'No agent is named "nobody". ripple agent list shows the agents.\n',
      exitCode: 1,
    };
    expect(results).toEqual([refusal, refusal]);
  });
});

describe('Listing agents', () => {
  it('lists the agents in name order with their status, under a header', async () => {
    const daemon = await startDaemon();
    for (const name of ['coordinator', 'builder-1']) {
      await runRipple(['agent', 'add', name], operatorEnvironment(daemon));
    }

    const listed = await runRipple(['agent', 'list'], operatorEnvironment(daemon));

    expect(listed).toEqual({
      stdout: 'NAME         STATUS\nbuilder-1    active\ncoordinator  active\n',
      stderr: '',
      exitCode: 0,
    });
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('prints nothing on stdout before any agent is registered, and says how to register one', async () => {
    const daemon = await startDaemon();

    const listed = await runRipple(['agent', 'list'], operatorEnvironment(daemon));

    expect(listed).toEqual({
      stdout: '',
      stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
      exitCode: 0,
    });
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });
});
