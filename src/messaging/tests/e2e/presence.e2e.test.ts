import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  logOnceItShows,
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
import { successOf, timestampFormat } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

describe('Telling whether an agent is there (ADR 0023)', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const isWaiting = async (observer: Client, name: string) => {
    const listed = successOf(await observer.callTool({ name: 'agents', arguments: {} }));
    const agents = listed.agents as { name: string; waiting: boolean }[];
    return agents.find((agent) => agent.name === name)?.waiting;
  };
  // A wait subscribes, and a closed connection reaches the daemon, a moment after the client acts:
  // this asks agents again until it shows the expected state, for at most settleDeadlineMs.
  const waitingOnceSettled = (observer: Client, name: string, expected: boolean) =>
    readOnceSettled(
      () => isWaiting(observer, name),
      (waiting) => waiting === expected,
      settleDeadlineMs,
    );

  const agentsAsTheOperatorSees = async () => {
    const { body } = await callOperatorApi(daemon, 'GET', '/operator/agents');
    return (body as { agents: Record<string, unknown>[] }).agents;
  };

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`shows an agent as waiting while its wait is open, and not once it returns, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-observer`, `${era}-waiter`];
      const observer = await connectAgent(daemon, await register(coordinator), era);
      const waiter = await connectAgent(daemon, await register(builder), era);
      const answered = waiter.callTool({ name: 'wait', arguments: { timeout_seconds: 30 } });
      const whileWaiting = await waitingOnceSettled(observer, builder, true);
      await observer.callTool({
        name: 'send',
        arguments: { to: builder, kind: 'note', body: 'Build the parser.' },
      });

      await answered;
      const afterAnswered = await isWaiting(observer, builder);

      expect(whileWaiting).toBe(true);
      expect(afterAnswered).toBe(false);
      await Promise.all([observer.close(), waiter.close()]);
    });

    it(`shows an agent as not waiting once its client leaves in the middle of a wait, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-watcher`, `${era}-leaver`];
      const observer = await connectAgent(daemon, await register(coordinator), era);
      const leaving = await connectAgent(daemon, await register(builder), era);
      const leftWaiting = leaving
        .callTool({ name: 'wait', arguments: { timeout_seconds: 30 } })
        .catch(() => 'disconnected');
      const whileWaiting = await waitingOnceSettled(observer, builder, true);

      await leaving.close();
      await leftWaiting;
      const afterLeaving = await waitingOnceSettled(observer, builder, false);

      expect(whileWaiting).toBe(true);
      expect(afterLeaving).toBe(false);
      await observer.close();
    });

    it(`shows when the caller was last seen as of now, and no time for an agent never seen, in the ${era} protocol era`, async () => {
      const [caller, absent] = [`${era}-seen-caller`, `${era}-never-seen`];
      const startedAt = Date.now();
      const client = await connectAgent(daemon, await register(caller), era);
      await register(absent);

      const listed = successOf(await client.callTool({ name: 'agents', arguments: {} }));

      const agentNamed = (name: string) =>
        (listed.agents as Record<string, unknown>[]).find((agent) => agent.name === name);
      expect(listed.now).toMatch(timestampFormat);
      expect(agentNamed(caller)).toEqual({
        name: caller,
        status: 'active',
        last_seen_at: expect.stringMatching(timestampFormat),
        waiting: false,
      });
      const [lastSeenAt, now] = [agentNamed(caller)?.last_seen_at, listed.now].map((time) =>
        Date.parse(String(time)),
      );
      expect(lastSeenAt).toBeGreaterThanOrEqual(startedAt);
      expect(now).toBeGreaterThanOrEqual(Number(lastSeenAt));
      expect(Date.now()).toBeGreaterThanOrEqual(Number(now));
      expect(agentNamed(absent)).toEqual({ name: absent, status: 'active', waiting: false });
      await client.close();
    });

    it(`advertises the presence fields in the result of agents, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-schema-reader`), era);

      const { tools } = await client.listTools();

      expect(tools.find((tool) => tool.name === 'agents')).toMatchObject({
        outputSchema: {
          type: 'object',
          required: ['you', 'version', 'now', 'agents'],
          properties: {
            now: { type: 'string' },
            agents: {
              items: {
                properties: { last_seen_at: { type: 'string' }, waiting: { type: 'boolean' } },
                required: ['name', 'status', 'waiting'],
              },
            },
          },
        },
      });
      await client.close();
    });
  }

  it('marks an agent seen when it only connects, before any tool call', async () => {
    const startedAt = Date.now();
    const connected = await connectAgent(daemon, await register('only-connected'), 'modern');

    const listed = await agentsAsTheOperatorSees();

    const agent = listed.find(({ name }) => name === 'only-connected');
    expect(agent).toEqual({
      name: 'only-connected',
      status: 'active',
      last_seen_at: expect.stringMatching(timestampFormat),
      waiting: false,
    });
    expect(Date.parse(String(agent?.last_seen_at))).toBeGreaterThanOrEqual(startedAt);
    await connected.close();
  });

  it('marks no agent seen for a request that is refused', async () => {
    const removedToken = await register('refused-removed');
    await runRipple(['agent', 'remove', 'refused-removed'], operatorEnvironment(daemon));
    const browsedToken = await register('refused-browsed');
    const presentToMcp = async (token: string, headers: Record<string, string> = {}) => {
      const response = await fetchDirectly(daemon.mcpUrl, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, ...headers },
        body: '{}',
      });
      return { status: response.status, body: await response.json() };
    };

    const answers = [
      await presentToMcp(removedToken),
      await presentToMcp(browsedToken, { origin: 'https://page.example' }),
    ];
    const listed = await agentsAsTheOperatorSees();

    const refused = listed.filter((agent) => String(agent.name).startsWith('refused-'));
    expect(answers).toMatchObject([
      { status: 401, body: { error: { data: { code: 'token_invalid' } } } },
      { status: 403 },
    ]);
    expect(await logOnceItShows(daemon, 'ripple: refused 403 /mcp untrusted_caller')).toContain(
      'ripple: refused 403 /mcp untrusted_caller',
    );
    expect(refused).toEqual([
      { name: 'refused-browsed', status: 'active', waiting: false },
      { name: 'refused-removed', status: 'removed', waiting: false },
    ]);
  });
});

describe('Presence across a restart of the daemon', () => {
  it('keeps when an agent was last seen across a restart', async () => {
    const daemon = await startDaemon();
    const token = (
      await runRipple(['agent', 'add', 'builder-1'], operatorEnvironment(daemon))
    ).stdout.trim();
    const client = await connectAgent(daemon, token, 'modern');
    const before = successOf(await client.callTool({ name: 'agents', arguments: {} }));
    await client.close();
    await daemon.stop();

    const restarted = await startDaemon(daemon.dataDirectory);
    const listed = await runRipple(['agent', 'list'], operatorEnvironment(restarted));

    const [seen] = before.agents as { last_seen_at: string }[];
    expect(listed.stdout).toBe(
      [
        'NAME       STATUS  LAST SEEN                 WAITING\n',
        `builder-1  active  ${seen?.last_seen_at}  no\n`,
      ].join(''),
    );
    await restarted.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });
});
