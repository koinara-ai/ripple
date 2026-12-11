import { workersFor } from './options';
import { agentNames, basePlan, type RunSettings, randomPeers } from './plans';
import type { AgentPlan } from './protocol';
import type { RunResult } from './results';
import { LoadRun } from './run';

// The scenarios of issue #52 that run as one steady phase: the topology, then the load, then the
// stop. The wait storm has phases of its own (wait-storm.ts), and so do real harnesses
// (harnesses.ts).

const peersPerAgent = 25;

export const steadyPlans =
  (settings: RunSettings, names: string[]) => (tokens: Record<string, string>) =>
    names.map(
      (name, index): AgentPlan => ({
        ...basePlan(settings, name, tokens[name] ?? '', index),
        rate: settings.options.rate,
        targets: randomPeers(names, name, peersPerAgent),
        kinds: ['note', 'question', 'result'],
        answerQuestions: true,
      }),
    );

const runFor = async (run: LoadRun) => {
  await run.startWaiting();
  await run.startSending();
  await Bun.sleep(run.settings.options.duration * 1000);
  await run.stopSending();
  return (await run.close()).result;
};

export const steady = async (settings: RunSettings): Promise<RunResult> => {
  const names = agentNames('agent', settings.agents);
  const run = await LoadRun.open(
    settings,
    names,
    steadyPlans(settings, names),
    workersFor(settings.agents, settings.options.workers),
  );
  return runFor(run);
};

type Coordinator = { readShare: number; waitDelaySeconds: number };

// Builders send questions and results to one coordinator, which answers every question. A share
// of the coordinator's batches can come from `read` instead of `wait`, and it can start waiting
// late, once its news has piled up.
const fanInWith = async (settings: RunSettings, coordinator: Coordinator): Promise<RunResult> => {
  const builders = agentNames('builder', settings.agents - 1);
  const names = ['coordinator', ...builders];
  const run = await LoadRun.open(
    settings,
    names,
    (tokens) =>
      names.map((name, index): AgentPlan => {
        const plan = basePlan(settings, name, tokens[name] ?? '', index);
        return name === 'coordinator'
          ? { ...plan, answerQuestions: true, ...coordinator }
          : {
              ...plan,
              rate: settings.options.rate,
              targets: ['coordinator'],
              kinds: ['question', 'result'],
            };
      }),
    workersFor(settings.agents, settings.options.workers),
  );
  return runFor(run);
};

export const fanIn = (settings: RunSettings) =>
  fanInWith(settings, { readShare: 0, waitDelaySeconds: 0 });

// Large bodies in a fan-in whose coordinator starts waiting halfway through, so that its first
// batches are full ones, cut at 10 messages or at the 50,000-character budget, some taken by
// wait and some by read.
export const largeBodies = (settings: RunSettings) =>
  fanInWith(settings, { readShare: 0.3, waitDelaySeconds: settings.options.duration / 2 });

type FanOutRound = {
  round: number;
  sendMilliseconds: number;
  makespanMilliseconds: number | undefined;
};

// One coordinator hands a note to every builder at once; each builder answers with a result.
// Rounds follow one another until the duration has passed.
export const fanOut = async (settings: RunSettings): Promise<RunResult> => {
  const builders = agentNames('builder', settings.agents - 1);
  const names = ['coordinator', ...builders];
  const run = await LoadRun.open(
    settings,
    names,
    (tokens) =>
      names.map(
        (name, index): AgentPlan => ({
          ...basePlan(settings, name, tokens[name] ?? '', index),
          resultForNotes: name !== 'coordinator',
        }),
      ),
    workersFor(settings.agents, settings.options.workers),
  );
  const coordinator = run.workerHolding('coordinator');
  await run.startWaiting();
  const rounds: FanOutRound[] = [];
  const deadline = Date.now() + settings.options.duration * 1000;
  for (let round = 1; Date.now() < deadline; round += 1) {
    const done = coordinator
      .next('round-done', {
        timeoutMilliseconds: 60_000,
        matches: (event) => event.round === round,
      })
      .catch(() => undefined);
    coordinator.send({
      command: 'burst',
      from: 'coordinator',
      to: builders,
      kind: 'note',
      bodySize: settings.bodySize,
      round,
    });
    const sent = await coordinator.next('burst-sent', {
      matches: (event) => event.round === round,
    });
    const finished = await done;
    rounds.push({
      round,
      sendMilliseconds: sent.sendMilliseconds,
      makespanMilliseconds: finished?.makespanMilliseconds,
    });
    await Bun.sleep(1_000);
  }
  run.recordFigure('rounds', rounds);
  await run.stopSending();
  return (await run.close()).result;
};

// Concurrent retries: every agent sends each key several times at once, from both eras.
export const retries = async (settings: RunSettings): Promise<RunResult> => {
  const names = agentNames('agent', settings.agents);
  const run = await LoadRun.open(
    settings,
    names,
    (tokens) =>
      names.map(
        (name, index): AgentPlan => ({
          ...basePlan(settings, name, tokens[name] ?? '', index),
          targets: randomPeers(names, name, 5),
        }),
      ),
    workersFor(settings.agents, settings.options.workers),
  );
  await run.startWaiting();
  await run.tell(
    { command: 'retry-storm', rounds: 20, copies: 6, conflictEvery: 5 },
    'retries-done',
  );
  run.note(
    'Each agent sent 20 keys, each 6 times at once, alternating its own session and one of the other era; every fifth key had one copy with another body.',
  );
  await run.stopSending();
  return (await run.close()).result;
};
