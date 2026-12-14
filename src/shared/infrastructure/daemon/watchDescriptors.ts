import { readdirSync } from 'node:fs';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';

// Bun gives a server no hook for a refused accept: at the open-file limit the daemon closes each
// new connection and logs nothing, and clients see only ECONNRESET (#209). So the daemon counts
// its own descriptors and says so before the limit binds.

const checkEveryMs = 1000;
const quietForMs = 60_000;
const warnAtShare = 0.9;

type Check = {
  open: number;
  limit: number;
  now: number;
  lastLoggedAt: number | undefined;
  log: (line: string) => void;
};

// Returns when it last logged.
export const checkDescriptors = ({ open, limit, now, lastLoggedAt, log }: Check) => {
  const quiet = now - (lastLoggedAt ?? Number.NEGATIVE_INFINITY) < quietForMs;
  if (open < limit * warnAtShare || quiet) {
    return lastLoggedAt;
  }
  log(
    `ripple: ${open} of ${limit} file descriptors are open; at the limit every new connection is refused. Raise the open-file limit of the daemon (ulimit -n, LimitNOFILE).`,
  );
  return now;
};

export const parseLimit = (text: string) => {
  const limit = Number(text);
  return Number.isInteger(limit) && limit > 0 ? limit : undefined;
};

// The soft limit the daemon runs under, which Bun has already raised: a child shell inherits it.
// Stryker disable BlockStatement: an empty catch returns undefined, as its return does
export const softLimit = (shell = 'sh') => {
  try {
    const answer = Bun.spawnSync([shell, '-c', 'ulimit -n']);
    return parseLimit(answer.stdout.toString());
  } catch {
    return undefined; // no sh, as on Windows
  }
};
// Stryker restore BlockStatement

// Counting needs a descriptor itself: at the limit it fails, and that failure is the answer.
export const openCount = (limit: number, list: () => string[] = () => readdirSync('/dev/fd')) => {
  try {
    return list().length;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EMFILE' ? limit : 0;
  }
};

type Watch = {
  count: (limit: number) => number;
  log: (line: string) => void;
  everyMs: number;
};

// shortcut: needs /dev/fd and sh, so it does nothing on Windows; upgrade when Windows is served.
export const watchDescriptors = (
  limit: number | undefined,
  { count = openCount, log = logLine, everyMs = checkEveryMs }: Partial<Watch> = {},
) => {
  if (limit === undefined) {
    return () => undefined;
  }
  let lastLoggedAt: number | undefined;
  const timer = setInterval(() => {
    const now = performance.now();
    lastLoggedAt = checkDescriptors({ open: count(limit), limit, now, lastLoggedAt, log });
  }, everyMs);
  // Stryker disable next-line all: unref only lets the process end, which the listener prevents anyway
  timer.unref();
  return () => clearInterval(timer);
};
