import type { Subprocess } from 'bun';
import { endGroup } from '../headless-harnesses';
import { LiveProcesses } from '../live-processes';

// Every long-lived process the load test starts, from its spawn until it exits: a daemon starting
// while its run opens, the daemon restarted after a stop, client processes and harness sessions.
// Each leads a process group of its own (spawned detached), so stopping it also stops what it
// started, and whatever ends the load test stops them all through `live`.
export const live = new LiveProcesses();

// #145: a daemon holding thousands of 2025-era waits may not end on SIGTERM, so it is killed after
// this grace. Client processes keep no state and get none.
export const daemonGraceMilliseconds = 30_000;

export const track = <Child extends Subprocess>(child: Child, graceMilliseconds: number): Child => {
  const forget = live.track(() => endGroup(child.pid, graceMilliseconds));
  void child.exited.then(forget);
  return child;
};
