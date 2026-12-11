import { callOperator, startDaemon } from './daemon';
import { workersFor } from './options';
import { agentNames, basePlan, type RunSettings, randomPeers } from './plans';
import { type AgentPlan, type Era, now } from './protocol';
import { saveResult } from './result-files';
import type { RunResult } from './results';
import { type Closed, LoadRun } from './run';
import { steadyPlans } from './scenarios';
import { summarize } from './stats';
import {
  analyseStorm,
  type Marked,
  type StormFacts,
  sendAfterLimit,
  splitBurstToKilled,
  type Tokens,
  tokenTargets,
} from './wait-storm-analysis';
import type { WorkerHandle } from './workers';

// Scenario 4 of issue #52: a thousand connections at once, hundreds of concurrent waits, then the
// ways a wait ends other than with news. Phases 0 to 6 share one daemon; the SIGTERM under load
// gets a daemon of its own, so that the messages it strands do not blur the not-delivered count of the
// others.

type Storm = {
  run: LoadRun;
  names: string[];
  eraOf: Map<string, Era>;
  sender: WorkerHandle;
  marks: Map<WorkerHandle, Record<string, Marked>>;
};

const markAll = async (storm: Storm, label: string) => {
  const handles = storm.run.workers();
  const events = await storm.run.tell({ command: 'mark', label }, 'marked');
  handles.forEach((handle, index) => {
    const event = events[index];
    if (event !== undefined) {
      storm.marks.set(handle, { ...storm.marks.get(handle), [label]: event });
    }
  });
};

const burst = async (storm: Storm, to: string[], round: number) => {
  storm.sender.send({
    command: 'burst',
    from: 'sender',
    to,
    kind: 'note',
    bodySize: storm.run.settings.bodySize,
    round,
  });
  return storm.sender.next('burst-sent', { matches: (event) => event.round === round });
};

const openStorm = async (settings: RunSettings): Promise<Storm> => {
  const names = agentNames('agent', settings.agents);
  const everyone = ['sender', ...names];
  const run = await LoadRun.open(
    settings,
    everyone,
    (tokens) =>
      everyone.map(
        (name, index): AgentPlan => ({
          ...basePlan(settings, name, tokens[name] ?? '', index),
          rate: name === 'sender' ? 0 : settings.options.rate,
          targets: name === 'sender' ? [] : randomPeers(names, name, 25),
          kinds: ['note', 'result'],
        }),
      ),
    workersFor(settings.agents, settings.options.workers),
  );
  const eraOf = new Map(run.agentPlans().map((agent) => [agent.name, agent.era] as const));
  return { run, names, eraOf, sender: run.workerHolding('sender'), marks: new Map() };
};

const countErrors = (errors: string[]) => {
  const counts: Record<string, number> = {};
  for (const error of errors) {
    counts[error] = (counts[error] ?? 0) + 1;
  }
  return counts;
};

// Phase 0: a thousand TCP connections opened at once, as harnesses that all start together would,
// against the listen backlog (on macOS, kern.ipc.somaxconn caps it, 128 by default).
const connectStorm = async (storm: Storm, total = 1_000) => {
  const outcomes = await Promise.all(
    Array.from({ length: total }, async () => {
      const started = now();
      try {
        const socket = await Bun.connect({
          hostname: '127.0.0.1',
          port: storm.run.port(),
          socket: { data: () => undefined },
        });
        socket.end();
        return { milliseconds: now() - started };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
  const times = outcomes.flatMap((outcome) =>
    'milliseconds' in outcome ? [outcome.milliseconds] : [],
  );
  storm.run.recordFigure('connectStorm', {
    connections: total,
    connected: times.length,
    connect: summarize(times),
    errors: countErrors(outcomes.flatMap((outcome) => ('error' in outcome ? [outcome.error] : []))),
  });
};

// Phases 1 and 2: every agent holds a wait, then one burst of notes ends them all at once.
const holdAndBurst = async (storm: Storm) => {
  const { run } = storm;
  await run.startWaiting();
  await Bun.sleep(5_000);
  const held = await run.sample();
  await markAll(storm, 'burst-start');
  const sent = await burst(storm, storm.names, 1);
  await Bun.sleep(5_000);
  await markAll(storm, 'burst-end');
  run.recordFigure('hold', {
    waits: storm.names.length,
    rssMegabytes: held.rssMegabytes,
    fileDescriptors: held.fileDescriptors,
  });
  return { sendMilliseconds: sent.sendMilliseconds, sendErrors: sent.errors };
};

// Phase 3: steady load while every wait is cancelled after 0.2 to 2 seconds and started again.
const cancelledWaits = async (storm: Storm) => {
  const { run } = storm;
  await run.tell({ command: 'cancel-waits', minMilliseconds: 200, maxMilliseconds: 2_000 }, 'ok');
  await markAll(storm, 'cancel-start');
  await run.startSending();
  await Bun.sleep(run.settings.options.duration * 1000);
  await run.stopSending();
  await run.tell({ command: 'keep-waits' }, 'ok');
  await Bun.sleep(3_000);
  await markAll(storm, 'cancel-end');
  const after = await run.sample();
  run.recordFigure('afterCancels', {
    rssMegabytes: after.rssMegabytes,
    fileDescriptors: after.fileDescriptors,
  });
};

// Phase 4: one client process dies mid-wait, its agents get news, and a fresh process for the same
// agents looks for it, as a restarted harness would.
const killedClients = async (storm: Storm): Promise<Set<string>> => {
  const { run } = storm;
  const victim = run.workers().find((handle) => handle !== storm.sender);
  if (victim === undefined) {
    run.note('Phase 4 skipped: it needs at least two client processes.');
    return new Set();
  }
  const plans = victim.agentPlans();
  const killed = plans.map((agent) => agent.name);
  await run.kill(victim);
  await Bun.sleep(1_000);
  const sent = await burst(storm, killed, 2);
  await Bun.sleep(2_000);
  const replacement = await run.startWorker(plans.map((agent) => ({ ...agent, listen: false })));
  replacement.send({ command: 'peek' });
  const peeked = await replacement.next('peeked');
  const found = new Set(Object.values(peeked.delivered).flat());
  run.recordFigure('disconnect', {
    agents: killed.length,
    eras: {
      modern: killed.filter((name) => storm.eraOf.get(name) === 'modern').length,
      legacy: killed.filter((name) => storm.eraOf.get(name) === 'legacy').length,
    },
    ...splitBurstToKilled(sent.ids, found),
    peekErrors: peeked.errors,
  });
  return new Set(killed);
};

// Phase 5: the operator rotates the tokens of some waiting agents and removes others.
const rotationsAndRemovals = async (storm: Storm, excluded: Set<string>): Promise<Tokens> => {
  const candidates = storm.names.filter((name) => !excluded.has(name));
  const { rotated, removed } = tokenTargets(candidates);
  const actedAt: Record<string, number> = {};
  const act = async (name: string, action: 'rotate' | 'remove') => {
    actedAt[name] = now();
    await storm.run.operate('POST', `/operator/agents/${name}/${action}`);
  };
  await Promise.all([
    ...rotated.map((name) => act(name, 'rotate')),
    ...removed.map((name) => act(name, 'remove')),
  ]);
  await Bun.sleep(5_000);
  return { rotated, removed, actedAt };
};

// Phase 6: subscriptions/listen streams past the SDK's limit of 1024, then a tool call.
const listenPastTheLimit = async (storm: Storm, excluded: Set<string>) => {
  const { run } = storm;
  const listener = storm.sender
    .agentPlans()
    .find(
      (agent) => agent.era === 'modern' && agent.name !== 'sender' && !excluded.has(agent.name),
    );
  if (listener === undefined) {
    run.note('Phase 6 skipped: no 2026-era agent left to listen.');
    return;
  }
  const existing = run
    .agentPlans()
    .filter((agent) => agent.era === 'modern' && agent.listen && !excluded.has(agent.name)).length;
  storm.sender.send({ command: 'listen-flood', agent: listener.name, count: 1_100 });
  const flood = await storm.sender.next('listen-flooded', { timeoutMilliseconds: 600_000 });
  const after = await run.sample();
  const probe = await burst(storm, [listener.name], 3);
  run.recordFigure('listenLimit', {
    streamsBefore: existing,
    opened: flood.opened,
    refused: flood.refused,
    errors: flood.errors,
    fileDescriptors: after.fileDescriptors,
    rssMegabytes: after.rssMegabytes,
    sendAfterLimit: sendAfterLimit(probe),
  });
};

// The phases cut out of each process's records by their marks.
const analyse = (storm: Storm, closed: Closed, phases: Omit<StormFacts, 'eraOf'>) => {
  const records = [...storm.marks].flatMap(([handle, marks]) => {
    const report = closed.reportOf(handle);
    return report === undefined ? [] : [{ report, marks }];
  });
  Object.assign(
    closed.result.scenarioFigures,
    analyseStorm(records, { ...phases, eraOf: storm.eraOf }, closed.result.store),
  );
};

const stormPhases = async (settings: RunSettings): Promise<RunResult> => {
  const storm = await openStorm(settings);
  await connectStorm(storm);
  const burstToAll = await holdAndBurst(storm);
  await cancelledWaits(storm);
  const killed = await killedClients(storm);
  await markAll(storm, 'tokens-start');
  const tokens = await rotationsAndRemovals(storm, killed);
  await listenPastTheLimit(storm, new Set([...killed, ...tokens.rotated, ...tokens.removed]));
  await storm.run.stopSending();
  const closed = await storm.run.close();
  analyse(storm, closed, { burst: burstToAll, tokens, killed });
  await saveResult(closed.result, settings.options);
  return closed.result;
};

// Phase 7: SIGTERM while every agent sends and waits. Every receipt a client got must be in the
// store, and the daemon must start again on the same data directory.
const stopUnderLoad = async (settings: RunSettings): Promise<RunResult> => {
  const { options } = settings;
  const sigterm: RunSettings = {
    ...settings,
    label: `${settings.label}-sigterm`,
    options: { ...options, rate: Math.max(options.rate, 0.5) },
  };
  const names = agentNames('agent', settings.agents);
  const run = await LoadRun.open(
    sigterm,
    names,
    steadyPlans(sigterm, names),
    workersFor(settings.agents, options.workers),
  );
  await run.startWaiting();
  await run.startSending();
  await Bun.sleep(10_000);
  const closed = await run.closeUnderLoad();
  const again = await startDaemon({
    binary: options.binary,
    dataDirectory: closed.dataDirectory,
    fileDescriptorLimit: options.fileDescriptorLimit,
    fileDescriptorSoftLimit: options.fileDescriptorSoftLimit,
  });
  let listed: Awaited<ReturnType<typeof callOperator>>;
  try {
    listed = await callOperator(again, 'GET', '/operator/agents');
  } catch (error) {
    await again.stop();
    throw error;
  }
  const restartStop = await again.stop();
  const { result } = closed;
  result.scenarioFigures.sigterm = {
    exitCode: result.stop.exitCode,
    milliseconds: result.stop.milliseconds,
    receiptsMissingFromStore: result.store.notDelivered.missing.length,
    unreadWhenStopped: result.store.notDelivered.unread.length,
    restart: {
      agents: Array.isArray(listed.body.agents) ? listed.body.agents.length : 0,
      exitCode: restartStop.exitCode,
    },
  };
  await saveResult(result, options);
  return result;
};

export const waitStorm = async (settings: RunSettings): Promise<RunResult[]> => [
  await stormPhases(settings),
  await stopUnderLoad(settings),
];
