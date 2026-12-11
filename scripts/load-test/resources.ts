// What the samples of the daemon's process and store say: its memory, CPU, file descriptors,
// store and WAL over a run.

export type DaemonSample = {
  at: number;
  rssMegabytes: number;
  cpuSeconds: number;
  fileDescriptors: number | undefined;
  storeMegabytes: number;
  walMegabytes: number;
};

// ps prints the CPU time as [[dd-]hh:]mm:ss.cc.
export const cpuSeconds = (text: string): number => {
  const [days, clock] = text.includes('-') ? text.split('-') : ['0', text];
  const parts = (clock ?? '0').split(':').map(Number);
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return Number(days) * 86_400 + seconds;
};

// A line of `ps -o rss=,time=`: the resident set in KiB and the CPU time.
export const parseProcessLine = (line: string) => {
  const [rss = '0', time = '0'] = line.trim().split(/\s+/);
  return { rssMegabytes: Number(rss) / 1024, cpuSeconds: cpuSeconds(time) };
};

// The descriptors of an `lsof -F f` listing, one `f<number>` line each; none when it lists none,
// as when lsof could not read the process.
export const countDescriptors = (listing: string): number | undefined => {
  const descriptors = listing.split('\n').filter((line) => /^f\d+$/.test(line));
  return descriptors.length === 0 ? undefined : descriptors.length;
};

// From the moment every agent waits to the moment sending stopped, in milliseconds since the
// epoch.
export type LoadWindow = { started: number; ended: number };

// The load window of a run: it starts when every agent waits and ends the first time sending
// stops, so a scenario that stops sending again later (the wait storm) keeps its first end.
export class LoadClock {
  private started: number;
  private ended: number | undefined;

  constructor(at: number) {
    this.started = at;
  }

  start(at: number) {
    this.started = at;
  }

  stop(at: number) {
    this.ended ??= at;
  }

  // The window so far; a run closed before sending stopped ends at `at`.
  window(at: number): LoadWindow {
    return { started: this.started, ended: this.ended ?? at };
  }
}

export type ResourceSummary = {
  rssStartMegabytes: number;
  rssPeakMegabytes: number;
  rssEndMegabytes: number;
  // Undefined when fewer than two samples fell in the load window.
  cpuAveragePercent: number | undefined;
  cpuPeakPercent: number;
  fileDescriptorsPeak: number | undefined;
  storeMegabytes: number;
  walPeakMegabytes: number;
};

// The CPU average covers the load alone, not the connections before it or the drain after it;
// the peaks cover every sample.
export const summarizeResources = (
  samples: DaemonSample[],
  window: LoadWindow,
): ResourceSummary => {
  const first = samples[0];
  const last = samples.at(-1);
  const busy = samples.slice(1).map((sample, index) => {
    const previous = samples[index] ?? sample;
    const wall = (sample.at - previous.at) / 1000;
    return wall <= 0 ? 0 : ((sample.cpuSeconds - previous.cpuSeconds) / wall) * 100;
  });
  const descriptors = samples
    .map((sample) => sample.fileDescriptors)
    .filter((value): value is number => value !== undefined);
  const during = samples.filter(
    (sample) => sample.at >= window.started && sample.at <= window.ended,
  );
  const [loadFirst, loadLast] = [during[0], during.at(-1)];
  const wall =
    loadFirst !== undefined && loadLast !== undefined ? (loadLast.at - loadFirst.at) / 1000 : 0;
  return {
    rssStartMegabytes: first?.rssMegabytes ?? 0,
    rssPeakMegabytes: Math.max(0, ...samples.map((sample) => sample.rssMegabytes)),
    rssEndMegabytes: last?.rssMegabytes ?? 0,
    cpuAveragePercent:
      wall <= 0 || loadFirst === undefined || loadLast === undefined
        ? undefined
        : ((loadLast.cpuSeconds - loadFirst.cpuSeconds) / wall) * 100,
    cpuPeakPercent: Math.max(0, ...busy),
    fileDescriptorsPeak: descriptors.length === 0 ? undefined : Math.max(...descriptors),
    storeMegabytes: last?.storeMegabytes ?? 0,
    walPeakMegabytes: Math.max(0, ...samples.map((sample) => sample.walMegabytes)),
  };
};
