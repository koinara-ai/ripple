import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { endGroup, sessionGraceMilliseconds } from '../headless-harnesses';
import { live } from './children';
import {
  addAgents,
  callOperator,
  type Daemon,
  sampleDaemonWithDescriptors,
  startDaemon,
  startSampling,
} from './daemon';
import { writeHistory } from './history';
import { agentsOfSilentProcesses, type RunSettings } from './plans';
import type { AgentPlan, Command, WorkerEvent, WorkerReport } from './protocol';
import { type DaemonSample, LoadClock } from './resources';
import { checkStore, saveResult } from './result-files';
import { composeResult, mergeReports, type RunResult } from './results';
import { broadcast, splitAgents, startWorkers, type WorkerHandle } from './workers';

// One run: a fresh daemon and data directory, the agents registered and connected in client
// processes, the load, then a stop and a look at the store for messages not delivered or delivered twice.

export type Closed = {
  result: RunResult;
  reportOf: (handle: WorkerHandle) => WorkerReport | undefined;
  dataDirectory: string;
};

const settleMilliseconds = 2_000;

// Runs not closed yet. The entry abandons them when it ends, fails or receives SIGINT, SIGTERM or
// SIGHUP, and then stops every child process still running, such as a daemon whose run was still
// opening (children.ts). Every caller awaits the same abandonment.
const openRuns = new Set<LoadRun>();

let abandoning: Promise<void> | undefined;

export const abandonOpenRuns = () => {
  abandoning ??= (async () => {
    await Promise.all([...openRuns].map((run) => run.abandon()));
    await live.stopAll();
  })();
  return abandoning;
};

// Stops a daemon that started but whose run could not open.
const stopOnFailure = async <Value>(daemon: Daemon, open: () => Promise<Value>) => {
  try {
    return await open();
  } catch (error) {
    await daemon.stop();
    throw error;
  }
};

export class LoadRun {
  private readonly retired = new Map<WorkerHandle, WorkerReport>();
  private readonly sessions = new Set<Subprocess>();
  private abandoning: Promise<void> | undefined;
  private readonly notes: string[] = [];
  private readonly scenarioFigures: Record<string, unknown> = {};
  private readonly load = new LoadClock(Date.now());

  private constructor(
    readonly settings: RunSettings,
    private readonly daemon: Daemon,
    private readonly tokens: Record<string, string>,
    private handles: WorkerHandle[],
    private readonly connectFailures: Record<string, number>,
    private readonly sampler: ReturnType<typeof startSampling>,
  ) {}

  static async open(
    settings: RunSettings,
    names: string[],
    plan: (tokens: Record<string, string>) => AgentPlan[],
    workerCount: number,
  ): Promise<LoadRun> {
    const { options } = settings;
    const dataDirectory = join(options.out, settings.label, 'data');
    await mkdir(dataDirectory, { recursive: true });
    const start = () =>
      startDaemon({
        binary: options.binary,
        dataDirectory,
        fileDescriptorLimit: options.fileDescriptorLimit,
        fileDescriptorSoftLimit: options.fileDescriptorSoftLimit,
      });
    let daemon = await start();
    const tokens = await stopOnFailure(daemon, () => addAgents(daemon, names));
    if (options.history > 0) {
      await daemon.stop();
      writeHistory(join(dataDirectory, 'ripple.db'), names, options.history);
      daemon = await start();
    }
    const running = daemon;
    const sampler = startSampling(running, options.sampleMilliseconds);
    const { handles, failed } = await stopOnFailure(running, async () => {
      try {
        return await startWorkers(running.mcpUrl, splitAgents(plan(tokens), workerCount));
      } catch (error) {
        await sampler.stop();
        throw error;
      }
    });
    const run = new LoadRun(settings, running, tokens, handles, failed, sampler);
    openRuns.add(run);
    return run;
  }

  mcpUrl(): string {
    return this.daemon.mcpUrl;
  }

  port(): number {
    return this.daemon.port;
  }

  tokenOf(agent: string): string {
    return this.tokens[agent] ?? '';
  }

  workers(): WorkerHandle[] {
    return [...this.handles];
  }

  workerHolding(agent: string): WorkerHandle {
    const holder = this.handles.find((handle) => handle.holds(agent));
    if (holder === undefined) {
      throw new Error(`no client process holds ${agent}`);
    }
    return holder;
  }

  agentPlans(): AgentPlan[] {
    return [...this.handles, ...this.retired.keys()].flatMap((handle) => handle.agentPlans());
  }

  tell<Type extends WorkerEvent['type']>(command: Command, answer: Type) {
    return broadcast(this.handles, command, answer);
  }

  async startWaiting() {
    await this.tell({ command: 'start-waiting' }, 'waiting');
    this.load.start(Date.now());
  }

  async startSending() {
    await this.tell({ command: 'start-sending' }, 'sending');
  }

  // The load ends the first time sending stops; the reactions already under way still finish.
  async stopSending() {
    this.load.stop(Date.now());
    await this.tell({ command: 'stop-sending' }, 'quiet');
  }

  // Kills a client process mid-wait, keeping what it reported until then: only its waits in
  // progress die with it.
  async kill(handle: WorkerHandle) {
    this.retired.set(handle, await handle.report());
    await handle.kill();
    this.handles = this.handles.filter((other) => other !== handle);
  }

  async startWorker(agents: AgentPlan[]): Promise<WorkerHandle> {
    const { handles, failed } = await startWorkers(this.daemon.mcpUrl, [agents]);
    for (const [reason, total] of Object.entries(failed)) {
      this.connectFailures[reason] = (this.connectFailures[reason] ?? 0) + total;
    }
    const [started] = handles;
    if (started === undefined) {
      throw new Error('no client process started');
    }
    this.handles = [...this.handles, started];
    return started;
  }

  note(text: string) {
    this.notes.push(text);
  }

  recordFigure(name: string, value: unknown) {
    this.scenarioFigures[name] = value;
  }

  sample(): Promise<DaemonSample> {
    return sampleDaemonWithDescriptors(this.daemon);
  }

  operate(method: 'GET' | 'POST', path: string) {
    return callOperator(this.daemon, method, path);
  }

  // After a failure: the sessions and client processes die, the daemon stops, then the sampler.
  // Once: a second call awaits the first, and the run stays open until it is done.
  abandon(): Promise<void> {
    this.abandoning ??= (async () => {
      this.killSessions();
      await Promise.all(this.handles.map((handle) => handle.kill()));
      await this.daemon.stop();
      await this.sampler.stop();
    })().finally(() => openRuns.delete(this));
    return this.abandoning;
  }

  // Processes the scenario starts beside the load, such as real harness sessions: abandoning the
  // run kills them too.
  adoptSession(session: Subprocess) {
    this.sessions.add(session);
    void session.exited.then(() => this.sessions.delete(session));
  }

  // Each session leads its own process group (harnesses.ts), ended with everything it started.
  killSessions() {
    for (const session of this.sessions) {
      void endGroup(session.pid, sessionGraceMilliseconds);
    }
  }

  // A graceful stop after the load: the last reactions settle, then the daemon stops.
  async close(): Promise<Closed> {
    await Bun.sleep(settleMilliseconds);
    const stop = await this.stopDaemon();
    return this.finish(stop);
  }

  // SIGTERM while the agents still send and wait; they stop sending once the daemon is gone.
  async closeUnderLoad(): Promise<Closed> {
    this.load.stop(Date.now());
    const stop = await this.stopDaemon();
    await this.tell({ command: 'stop-sending' }, 'quiet').catch(() => undefined);
    return this.finish(stop);
  }

  // No wait starts once the workers have answered, so the stop's empty results end every loop.
  private async stopDaemon() {
    await this.tell({ command: 'end-waits' }, 'ending');
    return this.daemon.stop();
  }

  private async finish(stop: {
    exitCode: number;
    milliseconds: number;
    killed: boolean;
  }): Promise<Closed> {
    await this.tell({ command: 'settle-waits' }, 'settled').catch(() => undefined);
    const samples = await this.sampler.stop();
    const collected = await Promise.all(
      this.handles.map(
        async (handle) => [handle, await handle.report().catch(() => undefined)] as const,
      ),
    );
    for (const handle of this.handles) {
      handle.stop();
    }
    const byHandle = new Map<WorkerHandle, WorkerReport | undefined>([
      ...collected,
      ...this.retired,
    ]);
    const unreportedAgents = this.unreportedAgents(collected);
    const reports = [...byHandle.values()].filter(
      (report): report is WorkerReport => report !== undefined,
    );
    const merged = mergeReports(reports);
    const result = composeResult({
      settings: this.settings,
      agents: this.agentPlans(),
      workers: this.handles.length + this.retired.size,
      merged,
      store: checkStore(join(this.daemon.dataDirectory, 'ripple.db'), merged, unreportedAgents),
      samples,
      stop,
      loadWindow: this.load.window(Date.now()),
      connectFailures: this.connectFailures,
      notes: this.notes,
      scenarioFigures: this.scenarioFigures,
    });
    await this.save(result, samples);
    openRuns.delete(this);
    return {
      result,
      reportOf: (handle) => byHandle.get(handle),
      dataDirectory: this.daemon.dataDirectory,
    };
  }

  private unreportedAgents(collected: (readonly [WorkerHandle, WorkerReport | undefined])[]) {
    const unreported = collected.filter(([, report]) => report === undefined);
    if (unreported.length > 0) {
      this.note(
        `${unreported.length} client processes sent no report; messages to their agents are left out of the not-delivered count.`,
      );
    }
    return agentsOfSilentProcesses(
      collected.map(([handle, report]) => ({
        agents: handle.agentPlans().map((agent) => agent.name),
        reported: report !== undefined,
      })),
    );
  }

  private async save(result: RunResult, samples: DaemonSample[]) {
    await saveResult(result, this.settings.options);
    const directory = join(this.settings.options.out, this.settings.label);
    await writeFile(join(directory, 'samples.json'), `${JSON.stringify(samples)}\n`);
    await writeFile(join(directory, 'daemon.log'), this.daemon.log());
  }
}
