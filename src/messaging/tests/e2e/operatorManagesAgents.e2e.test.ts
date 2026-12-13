import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  readOnceSettled,
  removeDataDirectory,
  runRipple,
  settleDeadlineMs,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import { timestampFormat } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// What /mcp answers a token before any tool runs.
const mcpAnswerTo = async (daemon: RunningDaemon, token: string) => {
  const response = await fetchDirectly(daemon.mcpUrl, {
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
        agents: expect.arrayContaining([
          expect.objectContaining({ name: 'leaving', status: 'removed' }),
        ]),
      });
      await client.close();
    }
    expect((await ripple('agent', 'list')).stdout).toMatch(/^leaving +removed +never +no$/m);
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
      ['agent', 'rotate', 'no/body'],
    ];

    const results = await Promise.all(commands.map((args) => ripple(...args)));

    const refusalOf = (name: string) => ({
      stdout: '',
      stderr: `No agent is named "${name}". ripple agent list shows the agents.\n`,
      exitCode: 1,
    });
    expect(results).toEqual([refusalOf('nobody'), refusalOf('nobody'), refusalOf('no/body')]);
  });
});

describe('Listing agents', () => {
  it('lists the agents in name order with their status and presence, under a header', async () => {
    const daemon = await startDaemon();
    for (const name of ['coordinator', 'builder-1']) {
      await runRipple(['agent', 'add', name], operatorEnvironment(daemon));
    }

    const listed = await runRipple(['agent', 'list'], operatorEnvironment(daemon));

    expect(listed).toEqual({
      stdout: [
        'NAME         STATUS  LAST SEEN  WAITING\n',
        'builder-1    active  never      no\n',
        'coordinator  active  never      no\n',
      ].join(''),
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

describe('The operator API for agents', () => {
  let daemon: RunningDaemon;

  beforeAll(async () => {
    daemon = await startDaemon();
    for (const args of [
      ['agent', 'add', 'builder-1'],
      ['agent', 'add', 'gone'],
      ['agent', 'remove', 'gone'],
    ]) {
      await runRipple(args, operatorEnvironment(daemon));
    }
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('answers each agent route with its status and body', async () => {
    const answers = [
      await callOperatorApi(daemon, 'GET', '/operator/agents'),
      await callOperatorApi(daemon, 'POST', '/operator/agents/builder-1/rotate'),
      await callOperatorApi(daemon, 'POST', '/operator/agents/builder-1/remove'),
    ];

    expect(answers).toEqual([
      {
        status: 200,
        body: {
          agents: [
            { name: 'builder-1', status: 'active', waiting: false },
            { name: 'gone', status: 'removed', waiting: false },
          ],
        },
      },
      {
        status: 200,
        body: { name: 'builder-1', token: expect.stringMatching(/^rpl_[A-Za-z0-9_-]{43}$/) },
      },
      {
        status: 200,
        body: { name: 'builder-1', abandoned: 0, rejected: 0, already_removed: false },
      },
    ]);
  });

  it('refuses an unknown agent with 404, a removed one with 409, and a wrong method as no route', async () => {
    const answers = [
      await callOperatorApi(daemon, 'POST', '/operator/agents/Not-A-Name/rotate'),
      await callOperatorApi(daemon, 'POST', '/operator/agents/%E0%A4%A/rotate'),
      await callOperatorApi(daemon, 'POST', '/operator/agents/gone/rotate'),
      await callOperatorApi(daemon, 'GET', '/operator/agents/gone/rotate'),
    ];

    expect(answers).toMatchObject([
      { status: 404, body: { error: { code: 'agent_unknown' } } },
      { status: 404, body: { error: { code: 'agent_unknown' } } },
      { status: 409, body: { error: { code: 'agent_removed' } } },
      { status: 404, body: { error: { code: 'route_unknown' } } },
    ]);
  });
});

describe('The operator API for agents, with presence', () => {
  it('answers the agents route with when each agent was last seen and whether it is waiting', async () => {
    const daemon = await startDaemon();
    const token = (
      await runRipple(['agent', 'add', 'builder-1'], operatorEnvironment(daemon))
    ).stdout.trim();
    const builder = await connectAgent(daemon, token, 'modern');
    const leftWaiting = builder
      .callTool({ name: 'wait', arguments: { timeout_seconds: 30 } })
      .catch(() => 'disconnected');
    // A wait subscribes a moment after the client sends it: this asks the route again until it
    // shows the agent waiting, for at most settleDeadlineMs.
    await readOnceSettled(
      () => callOperatorApi(daemon, 'GET', '/operator/agents'),
      (answer) => JSON.stringify(answer).includes('"waiting":true'),
      settleDeadlineMs,
    );

    const answer = await callOperatorApi(daemon, 'GET', '/operator/agents');

    expect(answer).toEqual({
      status: 200,
      body: {
        agents: [
          {
            name: 'builder-1',
            status: 'active',
            last_seen_at: expect.stringMatching(timestampFormat),
            waiting: true,
          },
        ],
      },
    });
    await builder.close();
    await leftWaiting;
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });
});
