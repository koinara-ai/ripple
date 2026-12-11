import { idsIn } from './agent-rules';
import { countOutcomes, describeFailure, LoadAgent } from './load-agent';
import { type Command, now, type WorkerEvent, type WorkerPlan } from './protocol';
import { Recorder } from './recorder';

// One client process of the load test: it connects its agents as real MCP SDK clients, obeys the
// orchestrator's commands on stdin and reports on stdout, one JSON object per line.

const emit = (event: WorkerEvent) => {
  process.stdout.write(`${JSON.stringify(event)}\n`);
};

const readPlan = async (lines: AsyncIterator<string>): Promise<WorkerPlan> => {
  const first = await lines.next();
  return JSON.parse(String(first.value)) as WorkerPlan;
};

// A few at a time: harness sessions do not all start in the same millisecond. The wait storm
// measures the opposite case on its own.
const connectAll = async (agents: LoadAgent[]) => {
  const failed: Record<string, number> = {};
  const concurrency = 25;
  let connected = 0;
  for (let start = 0; start < agents.length; start += concurrency) {
    const outcomes = await Promise.allSettled(
      agents.slice(start, start + concurrency).map((agent) => agent.connectSessions()),
    );
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') {
        connected += 1;
      } else {
        const reason = describeFailure(outcome.reason);
        failed[reason] = (failed[reason] ?? 0) + 1;
      }
    }
  }
  return { connected, failed };
};

const peekAll = async (agents: LoadAgent[]) => {
  const outcomes = await Promise.all(agents.map((agent) => agent.peek()));
  const delivered: Record<string, string[]> = {};
  agents.forEach((agent, index) => {
    const outcome = outcomes[index];
    if (outcome !== undefined) {
      agent.recordPeeked(outcome);
      delivered[agent.name()] = idsIn(outcome);
    }
  });
  emit({ type: 'peeked', delivered, errors: countOutcomes(outcomes) });
};

const forEachAgent = (agents: LoadAgent[], act: (agent: LoadAgent) => void) => {
  for (const agent of agents) {
    act(agent);
  }
};

const obey = async (command: Command, agents: LoadAgent[], recorder: Recorder) => {
  const named = (name: string) => agents.find((agent) => agent.name() === name);
  switch (command.command) {
    case 'start-waiting':
      forEachAgent(agents, (agent) => agent.startWaiting());
      emit({ type: 'waiting' });
      return;
    case 'start-sending':
      forEachAgent(agents, (agent) => agent.startSending());
      emit({ type: 'sending' });
      return;
    case 'stop-sending':
      await Promise.all(agents.map((agent) => agent.stopSending()));
      emit({ type: 'quiet' });
      return;
    case 'cancel-waits':
      forEachAgent(agents, (agent) =>
        agent.cancelWaitsWithin([command.minMilliseconds, command.maxMilliseconds]),
      );
      emit({ type: 'ok' });
      return;
    case 'keep-waits':
      forEachAgent(agents, (agent) => agent.keepWaits());
      emit({ type: 'ok' });
      return;
    case 'burst':
      await named(command.from)?.burst(command);
      return;
    case 'peek':
      await peekAll(agents);
      return;
    case 'retry-storm':
      await Promise.all(agents.map((agent) => agent.retryStorm(command)));
      emit({ type: 'retries-done' });
      return;
    case 'listen-flood':
      await named(command.agent)?.listenFlood(command.count);
      return;
    case 'end-waits':
      forEachAgent(agents, (agent) => agent.endWaits());
      emit({ type: 'ending' });
      return;
    case 'settle-waits':
      await Promise.all(agents.map((agent) => agent.settleWaits()));
      emit({ type: 'settled' });
      return;
    case 'mark':
      emit({ type: 'marked', label: command.label, at: now(), ...recorder.marks() });
      return;
    case 'report': {
      const usage = process.cpuUsage();
      emit({ type: 'report', report: recorder.report((usage.user + usage.system) / 1000) });
      return;
    }
  }
};

const lines = console[Symbol.asyncIterator]();
const plan = await readPlan(lines);
const recorder = new Recorder();
const agents = plan.agents.map((agentPlan) => new LoadAgent(agentPlan, plan.url, recorder, emit));
const { connected, failed } = await connectAll(agents);
emit({ type: 'ready', connected, failed });
for (;;) {
  const next = await lines.next();
  if (next.done) {
    break;
  }
  if (String(next.value).trim() === '') {
    continue;
  }
  const command = JSON.parse(String(next.value)) as Command;
  // Commands that take long (a burst, a retry storm) must not hold up the next one.
  void obey(command, agents, recorder).catch((error: unknown) =>
    emit({ type: 'log', text: `command ${command.command} failed: ${describeFailure(error)}` }),
  );
}

// The orchestrator closed stdin or died: nothing will ask this process for anything again.
process.exit(0);
