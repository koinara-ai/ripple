import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
} from '@/shared/tests/integration/inProcessDaemon';
import {
  lines,
  type OmpApi,
  type OmpContext,
  startShell,
} from '@/wake/infrastructure/adapters/omp/ripple';

// OMP as the extension sees it, idle with nothing pending: events raised by hand, and what the
// extension sent and logged.
const fakeOmp = () => {
  const handlers = new Map<string, (event: unknown, context: OmpContext) => void>();
  const logs: string[] = [];
  const sent: string[] = [];
  const context: OmpContext = {
    isIdle: () => true,
    getPendingToolApprovals: () => [],
    getPendingPlanReview: () => undefined,
    agent: { kind: 'main' },
  };
  const pi: OmpApi = {
    on: (event, handler) => handlers.set(event, handler),
    sendUserMessage: async (text) => {
      sent.push(text);
    },
    logger: { warn: (line) => logs.push(line) },
  };
  return {
    pi,
    logs,
    sent,
    emit: (event: string) => handlers.get(event)?.({ type: event }, context),
  };
};

const waitFor = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
  expect(condition()).toBe(true);
};

// Timers fired by hand, so no test waits on a clock.
const handClock = () => {
  const timers: { step: () => void; ms: number; live: boolean }[] = [];
  return {
    timers,
    schedule: (step: () => void, ms: number) => {
      const timer = { step, ms, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    live: () => timers.filter((timer) => timer.live),
  };
};

let daemon: InProcessDaemon;
let clients: Client[] = [];
let shells: ReturnType<typeof fakeOmp>[] = [];

beforeEach(async () => {
  daemon = await startInProcessDaemon();
});

afterEach(async () => {
  for (const omp of shells) {
    omp.emit('session_shutdown');
  }
  shells = [];
  await Promise.all(clients.map((client) => client.close()));
  clients = [];
  await daemon.stop();
});

const startExtension = (token: string, clock = handClock()) => {
  const omp = fakeOmp();
  startShell(omp.pi, {
    env: { RIPPLE_TOKEN: token, RIPPLE_PORT: String(daemon.port) },
    now: () => 0,
    schedule: clock.schedule,
  });
  omp.emit('session_start');
  shells.push(omp);
  return { omp, clock };
};

const connect = async (token: string) => {
  const client = await connectInProcess(daemon, token);
  clients.push(client);
  return client;
};

const send = (from: Client, to: string) =>
  from.callTool({ name: 'send', arguments: { to, kind: 'note', body: 'Go.' } });

const newsCall = (client: Client) => client.callTool({ name: 'news', arguments: {} });

// Runs `start`, and resolves once the request it opens is the one the daemon holds for the agent.
// The daemon holds one request per agent, and answers the one a newer request replaced with
// `replaced: true`: two probes of the same agent race, the one replaced proves the other holds,
// and that one's own `replaced` then proves the request `start` opened holds.
const holdsAfter = async <Started>(token: string, start: () => Started): Promise<Started> => {
  const [first, second] = [newsCall(await connect(token)), newsCall(await connect(token))];
  const replacedFirst = await Promise.race([first.then(() => true), second.then(() => false)]);
  const started = start();
  await (replacedFirst ? second : first);
  return started;
};

describe('The OMP extension against the daemon', () => {
  it('sends one pointer naming its own agent for a message', async () => {
    const coordinatorToken = await daemon.addAgent('coordinator');
    const builder = await connect(await daemon.addAgent('builder'));
    const { omp } = await holdsAfter(coordinatorToken, () => startExtension(coordinatorToken));

    await send(builder, 'coordinator');

    await waitFor(() => omp.sent.length > 0);
    expect(omp.sent).toEqual([
      '<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>',
    ]);
    expect(omp.logs).toEqual([]);
  });

  it('logs a refused token once with its fixed line, and retries through the backoff', async () => {
    const unknownToken = ['rpl', 'not', 'an', 'agent', 'token'].join('_');

    const { omp, clock } = startExtension(unknownToken);

    await waitFor(() => clock.live().length === 1);
    expect(omp.logs).toEqual([lines.causes.token_invalid]);
    expect(clock.live().map((timer) => timer.ms)).toEqual([1000]);
  });

  it('lets a newer request of the same agent take over, and the older one stops asking', async () => {
    const coordinatorToken = await daemon.addAgent('coordinator');
    const builder = await connect(await daemon.addAgent('builder'));
    const older = await holdsAfter(coordinatorToken, () => startExtension(coordinatorToken));
    const newer = await holdsAfter(coordinatorToken, () => startExtension(coordinatorToken));

    await send(builder, 'coordinator');

    await waitFor(() => newer.omp.sent.length > 0);
    expect(older.omp.sent).toEqual([]);
    expect(older.clock.live()).toEqual([]);
    expect([...older.omp.logs, ...newer.omp.logs]).toEqual([]);
  });
});
