import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { track } from './children';
import type { AgentPlan, Command, WorkerEvent, WorkerPlan, WorkerReport } from './protocol';

// The orchestrator's side of the client processes: it starts them, sends commands and collects
// their events by type.

type EventOf<Type extends WorkerEvent['type']> = Extract<WorkerEvent, { type: Type }>;

type Waiter = {
  matches: (event: WorkerEvent) => boolean;
  resolve: (event: WorkerEvent) => void;
};

const workerEntry = join(import.meta.dir, 'worker.ts');

export class WorkerHandle {
  private readonly buffered: WorkerEvent[] = [];
  private waiters: Waiter[] = [];
  private readonly exited: Promise<number>;

  private constructor(
    private readonly agents: AgentPlan[],
    private readonly child: Subprocess<'pipe', 'pipe', 'inherit'>,
  ) {
    this.exited = child.exited;
  }

  static start(plan: WorkerPlan): WorkerHandle {
    const child = track(
      Bun.spawn([process.execPath, workerEntry], {
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'inherit',
        // Bun's fetch holds at most 256 requests at once by default; a client process holds a
        // wait per session, plus their sends and listen streams.
        env: { ...process.env, BUN_CONFIG_MAX_HTTP_REQUESTS: '8192' },
        detached: true,
      }),
      0,
    );
    const handle = new WorkerHandle(plan.agents, child);
    void handle.readEvents();
    handle.write(plan);
    return handle;
  }

  agentPlans(): AgentPlan[] {
    return structuredClone(this.agents);
  }

  holds(agent: string): boolean {
    return this.agents.some((plan) => plan.name === agent);
  }

  send(command: Command) {
    this.write(command);
  }

  // The next event of a type, among those that match. A waiter that times out or outlives its
  // process is forgotten, so it never swallows a later event.
  next<Type extends WorkerEvent['type']>(
    type: Type,
    options: { timeoutMilliseconds?: number; matches?: (event: EventOf<Type>) => boolean } = {},
  ): Promise<EventOf<Type>> {
    const matches = (event: WorkerEvent) =>
      event.type === type && (options.matches?.(event as EventOf<Type>) ?? true);
    const index = this.buffered.findIndex(matches);
    if (index >= 0) {
      const [event] = this.buffered.splice(index, 1);
      return Promise.resolve(event as EventOf<Type>);
    }
    const { promise, resolve, reject } = Promise.withResolvers<EventOf<Type>>();
    const timeoutMilliseconds = options.timeoutMilliseconds ?? 600_000;
    const forget = (reason: string) => {
      this.waiters = this.waiters.filter((other) => other !== waiter);
      clearTimeout(timer);
      reject(new Error(`worker: no ${type}: ${reason}`));
    };
    const timer = setTimeout(() => forget(`${timeoutMilliseconds} ms passed`), timeoutMilliseconds);
    const waiter: Waiter = {
      matches,
      resolve: (event) => {
        clearTimeout(timer);
        resolve(event as EventOf<Type>);
      },
    };
    this.waiters.push(waiter);
    void this.exited.then((code) => forget(`its process exited ${code}`));
    return promise;
  }

  async report(): Promise<WorkerReport> {
    this.send({ command: 'report' });
    return (await this.next('report', { timeoutMilliseconds: 60_000 })).report;
  }

  async kill() {
    this.child.kill('SIGKILL');
    await this.exited;
  }

  stop() {
    this.child.kill('SIGTERM');
  }

  // A worker that was killed on purpose takes no more commands.
  private write(value: object) {
    try {
      this.child.stdin.write(`${JSON.stringify(value)}\n`);
      void Promise.resolve(this.child.stdin.flush()).catch(() => undefined);
    } catch {
      return;
    }
  }

  private async readEvents() {
    const decoder = new TextDecoder();
    let pending = '';
    for await (const chunk of this.child.stdout) {
      pending += decoder.decode(chunk, { stream: true });
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        if (line.trim() !== '') {
          this.dispatch(JSON.parse(line) as WorkerEvent);
        }
        newline = pending.indexOf('\n');
      }
    }
  }

  private dispatch(event: WorkerEvent) {
    if (event.type === 'log') {
      console.error(`load test worker: ${event.text}`);
      return;
    }
    const waiter = this.waiters.find((candidate) => candidate.matches(event));
    if (waiter === undefined) {
      this.buffered.push(event);
      return;
    }
    this.waiters = this.waiters.filter((other) => other !== waiter);
    waiter.resolve(event);
  }
}

// Splits the agents over the processes two by two, so that with eras alternating every process
// holds both, and never starts a process with no agent.
export const splitAgents = <Agent>(agents: Agent[], workers: number): Agent[][] => {
  const slices: Agent[][] = Array.from(
    { length: Math.max(1, Math.min(workers, Math.ceil(agents.length / 2))) },
    () => [],
  );
  agents.forEach((agent, index) => {
    slices[Math.floor(index / 2) % slices.length]?.push(agent);
  });
  return slices;
};

export const startWorkers = async (url: string, slices: AgentPlan[][]) => {
  const handles = slices.map((agents) => WorkerHandle.start({ url, agents }));
  // A process that never reports ready fails the start, and none of the others may outlive it.
  const ready = await Promise.all(handles.map((handle) => handle.next('ready'))).catch(
    async (error: unknown) => {
      await Promise.all(handles.map((handle) => handle.kill()));
      throw error;
    },
  );
  const failed: Record<string, number> = {};
  for (const event of ready) {
    for (const [reason, total] of Object.entries(event.failed)) {
      failed[reason] = (failed[reason] ?? 0) + total;
    }
  }
  return { handles, failed };
};

export const broadcast = <Type extends WorkerEvent['type']>(
  handles: WorkerHandle[],
  command: Command,
  answer: Type,
) => {
  for (const handle of handles) {
    handle.send(command);
  }
  return Promise.all(handles.map((handle) => handle.next(answer)));
};
