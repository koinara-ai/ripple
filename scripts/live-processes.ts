// What a run has started that must not outlive it, each with the way to stop it: harness sessions
// (as process groups) and daemons. A session leads a process group of its own, so the terminal's
// Ctrl+C reaches only the run: an interrupted run must stop all of them itself.
export class LiveProcesses {
  private readonly stops = new Set<() => Promise<void>>();
  private stopping: Promise<void> | undefined;

  // Returns the way to forget it once it has stopped on its own. A process the run starts after it
  // began stopping, such as the next scenario's daemon, is ended at once.
  track(stop: () => Promise<void>): () => void {
    if (this.stopping !== undefined) {
      void stop();
      return () => {};
    }
    this.stops.add(stop);
    return () => {
      this.stops.delete(stop);
    };
  }

  // One stop for every caller: an interruption and the run's own end wait on the same one.
  stopAll(): Promise<void> {
    this.stopping ??= this.stopEach();
    return this.stopping;
  }

  isStopping(): boolean {
    return this.stopping !== undefined;
  }

  private async stopEach(): Promise<void> {
    const stops = [...this.stops];
    this.stops.clear();
    await Promise.allSettled(stops.map((stop) => stop()));
  }
}

// One deletion at a time: an interruption and the run's own end can both ask for it, and two
// deletions of one tree at once leave parts of it behind. A deletion that fails is tried once more.
export const removeOnce = (remove: () => Promise<void>) => {
  let removing: Promise<void> | undefined;
  const one = (): Promise<void> => {
    removing ??= remove().finally(() => {
      removing = undefined;
    });
    return removing;
  };
  return async (): Promise<void> => {
    try {
      await one();
    } catch {
      await one();
    }
  };
};

// Works through the items in order, and starts none once the run is stopping: an interrupted run's
// handler is stopping what it started, and a new scenario would start a daemon and a session again.
export const eachUntilStopping = async <Item, Result>(
  live: LiveProcesses,
  items: readonly Item[],
  work: (item: Item) => Promise<Result>,
): Promise<Result[]> => {
  const results: Result[] = [];
  for (const item of items) {
    if (live.isStopping()) {
      break;
    }
    results.push(await work(item));
  }
  return results;
};

// On SIGINT, SIGTERM or SIGHUP: stop what the run started, which `stopping` names for the operator,
// and record the interruption. The run itself
// goes on to the end of its current step, and every step that would create something checks
// isStopping() first. Returns the run's settling, for its finally: stop whatever is left, clean up,
// and exit 130 as an interrupted command does, even when the cleanup fails. Cleaning up only then
// keeps a deletion from racing a step that still writes. Stopping can take seconds, so a repeated
// Ctrl+C is told to wait instead of killing the run halfway, which would leave its sessions and
// folders behind.
export const stopOnInterruption = (
  live: LiveProcesses,
  cleanUp: () => Promise<void>,
  stopping = "the run's sessions and daemons",
) => {
  let interrupted = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (interrupted) {
        console.error(`${signal}: the run is already stopping, and cleans up once its step ends`);
        return;
      }
      interrupted = true;
      console.error(`${signal}: stopping ${stopping}; it cleans up once its step ends`);
      void live.stopAll();
    });
  }
  return async (): Promise<void> => {
    try {
      await live.stopAll();
      await cleanUp();
    } finally {
      if (interrupted) {
        process.exit(130);
      }
    }
  };
};
