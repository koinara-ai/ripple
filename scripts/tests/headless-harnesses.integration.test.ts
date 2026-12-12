import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finishSession, type Place, startSession, stopSession } from '../headless-harnesses';
import { LiveProcesses } from '../live-processes';
import { startDaemon } from '../ripple-daemon';

const limits = { timeoutMinutes: 1, graceMilliseconds: 200 };

const signalled = (target: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(target, signal);
    return true;
  } catch {
    return false;
  }
};
const groupAlive = (leader: number) => signalled(-leader, 0);
const alive = (pid: number) => signalled(pid, 0);

// A stop that never ends shows as a failed assertion, not as the test's timeout.
const beforeDeadline = async <T>(work: Promise<T>): Promise<T | 'past the deadline'> => {
  let timer: Timer | undefined;
  const deadline = new Promise<'past the deadline'>((resolve) => {
    timer = setTimeout(() => resolve('past the deadline'), 2_000);
  });
  const outcome = await Promise.race([work, deadline]);
  clearTimeout(timer);
  return outcome;
};
const withinDeadline = async (stopping: Promise<unknown>) =>
  (await beforeDeadline(stopping.then(() => 'stopped'))) === 'stopped';

// Waits for a fact, never for a fixed time: the session has written the text to its transcript.
const printed = async (file: string, text: string) => {
  while (!(await Bun.file(file).text()).includes(text)) {
    await Bun.sleep(20);
  }
};

describe('A session', () => {
  let place: Place = { workspace: '', runDirectory: '', configuration: '' };
  let started: number[] = [];
  const start = (command: string[], live = new LiveProcesses()) => {
    const session = startSession({ name: 'session', command, place, live });
    started.push(session.process.pid);
    return session;
  };

  beforeEach(async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ripple-session-'));
    place = { workspace: directory, runDirectory: directory, configuration: directory };
    started = [];
  });
  afterEach(async () => {
    for (const leader of started) {
      signalled(-leader, 'SIGKILL');
    }
    await rm(place.runDirectory, { recursive: true, force: true });
  });

  it('stops what it started when it is stopped after it exited', async () => {
    const session = start(['sh', '-c', 'sleep 30 & exit 0']);
    const end = await finishSession(session, limits);
    const leftBehind = groupAlive(session.process.pid);

    const stopped = await withinDeadline(stopSession(session, 200));

    expect({ end, leftBehind, stopped, alive: groupAlive(session.process.pid) }).toEqual({
      end: { kind: 'exited', exitCode: 0 },
      leftBehind: true,
      stopped: true,
      alive: false,
    });
  });
  it('is stopped with everything it started when its run is interrupted', async () => {
    const live = new LiveProcesses();
    const session = start(['sh', '-c', 'sleep 30 & sleep 30'], live);

    const stopped = await withinDeadline(live.stopAll());

    expect({ stopped, alive: groupAlive(session.process.pid) }).toEqual({
      stopped: true,
      alive: false,
    });
  });
  it('lets a session end on SIGTERM within its grace', async () => {
    // Short sleeps: a SIGTERM that lands between sh's fork and the sleep's exec is lost in the child,
    // and sh runs its trap only once that foreground sleep ends (#345).
    const session = start([
      'sh',
      '-c',
      "trap 'echo terminated; exit 0' TERM; echo ready; i=0; while [ $i -lt 300 ]; do sleep 0.1; i=$((i + 1)); done",
    ]);
    await printed(session.transcript, 'ready');

    const stopped = await withinDeadline(stopSession(session, 1_000));

    expect({
      stopped,
      exitCode: session.process.exitCode,
      terminated: (await Bun.file(session.transcript).text()).includes('terminated'),
    }).toEqual({ stopped: true, exitCode: 0, terminated: true });
  });
  it('is killed once its grace is over when it ignores SIGTERM', async () => {
    const session = start(['sh', '-c', "trap '' TERM; echo ready; exec sleep 30"]);
    await printed(session.transcript, 'ready');

    const stopped = await withinDeadline(stopSession(session, 200));

    expect({ stopped, alive: groupAlive(session.process.pid) }).toEqual({
      stopped: true,
      alive: false,
    });
  });
  it('is stopped, and said to have timed out, when it outlives its time limit', async () => {
    const session = start(['sleep', '30']);

    const end = await finishSession(session, { timeoutMinutes: 0.005, graceMilliseconds: 200 });

    expect({ end, alive: groupAlive(session.process.pid) }).toEqual({
      end: { kind: 'timed out' },
      alive: false,
    });
  });
  it('reports its own exit when it ends within its time limit', async () => {
    const session = start(['sh', '-c', 'sleep 0.5; exit 3']);

    const end = await finishSession(session, { timeoutMinutes: 0.05, graceMilliseconds: 200 });

    expect(end).toEqual({ kind: 'exited', exitCode: 3 });
  });
});

// A stand-in for ripple serve, called as `<binary> serve --port 0 --data-dir <folder>`: it writes its
// pid in the folder, prints the line the daemon prints once it serves, then runs the given body,
// which must end on its own.
const daemonFixture = async (folder: string, body: string) => {
  const binary = join(folder, 'daemon');
  await writeFile(
    binary,
    `#!/bin/sh\n${body.replace('{serve}', () => `echo $$ > "$5/pid"; echo 'serving http://127.0.0.1:7475/mcp' >&2`)}\n`,
    { mode: 0o755 },
  );
  return binary;
};
const pidIn = async (folder: string) => Number(await readFile(join(folder, 'pid'), 'utf8'));

describe('A daemon', () => {
  let folder = '';

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-daemon-'));
  });
  afterEach(async () => {
    const pid = await pidIn(folder).catch(() => 0);
    if (pid > 0) {
      signalled(pid, 'SIGKILL');
    }
    await rm(folder, { recursive: true, force: true });
  });

  it('is started with the extra arguments and variables it is given', async () => {
    const binary = await daemonFixture(
      folder,
      `echo "$6 $7 $RIPPLE_WAKE_PROBE" > "$5/seen"; {serve}; exit 0`,
    );

    const daemon = await startDaemon({
      binary,
      dataDirectory: folder,
      live: new LiveProcesses(),
      graceMilliseconds: 200,
      args: ['--config', 'ripple.toml'],
      env: { RIPPLE_WAKE_PROBE: 'herdr' },
    });
    await daemon.stop();

    expect(await readFile(join(folder, 'seen'), 'utf8')).toBe('--config ripple.toml herdr\n');
  });
  it('lets a daemon end on SIGTERM within its grace', async () => {
    const binary = await daemonFixture(
      folder,
      `trap 'echo terminated > "$5/end"; exit 0' TERM; {serve}; i=0; while [ $i -lt 300 ]; do sleep 0.1; i=$((i + 1)); done`,
    );
    const daemon = await startDaemon({
      binary,
      dataDirectory: folder,
      live: new LiveProcesses(),
      graceMilliseconds: 1_000,
    });

    const stopped = await withinDeadline(daemon.stop());

    expect({
      stopped,
      terminated: await readFile(join(folder, 'end'), 'utf8').catch(() => ''),
    }).toEqual({ stopped: true, terminated: 'terminated\n' });
  });
  it('is killed once its grace is over when it hangs on SIGTERM', async () => {
    const binary = await daemonFixture(folder, "trap '' TERM; {serve}; exec sleep 30");
    const daemon = await startDaemon({
      binary,
      dataDirectory: folder,
      live: new LiveProcesses(),
      graceMilliseconds: 200,
    });

    const stopped = await withinDeadline(daemon.stop());

    expect({ port: daemon.port, stopped, alive: alive(await pidIn(folder)) }).toEqual({
      port: 7475,
      stopped: true,
      alive: false,
    });
  });
  it('is stopped when its run is interrupted', async () => {
    const binary = await daemonFixture(folder, '{serve}; exec sleep 30');
    const live = new LiveProcesses();
    await startDaemon({ binary, dataDirectory: folder, live, graceMilliseconds: 200 });

    const stopped = await withinDeadline(live.stopAll());

    expect({ stopped, alive: alive(await pidIn(folder)) }).toEqual({
      stopped: true,
      alive: false,
    });
  });
  // Never spawned, not killed at once: a killed child may still print its ready line first (#340).
  it('is never started when its run began stopping', async () => {
    const binary = await daemonFixture(folder, '{serve}; exec sleep 30');
    const live = new LiveProcesses();
    await live.stopAll();

    const started = await beforeDeadline(
      startDaemon({ binary, dataDirectory: folder, live, graceMilliseconds: 200 }).then(
        () => 'served',
        () => 'refused',
      ),
    );

    expect({ started, ran: await Bun.file(join(folder, 'pid')).exists() }).toEqual({
      started: 'refused',
      ran: false,
    });
  });
});
