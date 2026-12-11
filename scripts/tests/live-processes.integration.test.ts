import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A run in miniature: it tracks a process group and works until it is stopping (or at once, when
// asked to end on its own with exit code 1, and after 30 s at most), then takes a last step and logs it. It cleans up by logging too (after a line on its standard input when asked to be
// slow, failing when asked to), and says when it is ready.
const childSource = `
import { appendFileSync } from 'node:fs';
import { endGroup } from '${join(import.meta.dir, '..', 'headless-harnesses.ts')}';
import { LiveProcesses, stopOnInterruption } from '${join(import.meta.dir, '..', 'live-processes.ts')}';
const live = new LiveProcesses();
const sleeper = Bun.spawn(['sh', '-c', 'sleep 30 & sleep 30'], { detached: true, stdout: 'ignore' });
live.track(() => endGroup(sleeper.pid, 200));
const release = Promise.withResolvers();
if (process.env.CLEANUP === 'slow') process.stdin.on('data', () => release.resolve());
const settle = stopOnInterruption(live, async () => {
  console.log('cleaning');
  if (process.env.CLEANUP === 'slow') await release.promise;
  if (process.env.CLEANUP === 'failing') throw new Error('the folder would not go');
  appendFileSync(process.env.LOG, 'cleaned\\n');
}, process.env.STOPPING);
console.log('ready ' + sleeper.pid);
try {
  const giveUp = Date.now() + 30_000;
  while (!live.isStopping() && process.env.CLEANUP !== 'on its own' && Date.now() < giveUp) {
    await Bun.sleep(20);
  }
  await Bun.sleep(300);
  process.exitCode = 1;
  appendFileSync(process.env.LOG, 'run ended\\n');
} finally {
  await settle();
}
`;

const logOf = (log: string) => readFile(log, 'utf8').catch(() => '');

const groupAlive = (leader: number) => {
  try {
    process.kill(-leader, 0);
    return true;
  } catch {
    return false;
  }
};

// Every run a test started, killed with its group afterwards, whatever the test's outcome.
type Started = { run: number; group: number | undefined };
const started: Started[] = [];

const startRun = (log: string, cleanup: string, stopping?: string) => {
  const child = Bun.spawn(['bun', '-e', childSource], {
    env: {
      ...process.env,
      LOG: log,
      CLEANUP: cleanup,
      ...(stopping === undefined ? {} : { STOPPING: stopping }),
    },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const tracked: Started = { run: child.pid, group: undefined };
  started.push(tracked);
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let printed = '';
  const waitFor = async (pattern: RegExp) => {
    while (!pattern.test(printed)) {
      const { value, done } = await reader.read();
      if (done) {
        throw new Error(`the run ended before printing ${pattern}: ${printed}`);
      }
      printed += decoder.decode(value, { stream: true });
      tracked.group ??= Number(/ready (\d+)/.exec(printed)?.[1]) || undefined;
    }
    return pattern.exec(printed);
  };
  // Everything it printed, once it has ended.
  const rest = async () => {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      printed += decoder.decode(chunk.value, { stream: true });
    }
    return printed;
  };
  return { child, waitFor, rest };
};

describe('An interrupted run', () => {
  let folder = '';

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-interrupt-'));
  });
  afterEach(async () => {
    for (const { run, group } of started.splice(0)) {
      for (const target of group === undefined ? [run] : [run, -group]) {
        try {
          process.kill(target, 'SIGKILL');
        } catch {
          // It has ended already.
        }
      }
    }
    await rm(folder, { recursive: true, force: true });
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    'stops what it started, cleans up once the run has settled and exits 130 on %s',
    async (signal) => {
      const log = join(folder, 'log');
      const run = startRun(log, 'quick');
      const leader = Number((await run.waitFor(/ready (\d+)/))?.[1]);

      run.child.kill(signal);
      const exitCode = await run.child.exited;

      expect({ exitCode, log: await logOf(log), groupAlive: groupAlive(leader) }).toEqual({
        exitCode: 130,
        log: 'run ended\ncleaned\n',
        groupAlive: false,
      });
    },
  );
  it('says what it stops, when told', async () => {
    const run = startRun(join(folder, 'log'), 'quick', 'the Stryker run');
    await run.waitFor(/ready (\d+)/);

    run.child.kill('SIGINT');
    await run.child.exited;

    expect(await new Response(run.child.stderr).text()).toBe(
      'SIGINT: stopping the Stryker run; it cleans up once its step ends\n',
    );
  });

  it('ignores a second Ctrl+C while it cleans up', async () => {
    const log = join(folder, 'log');
    const run = startRun(log, 'slow');
    await run.waitFor(/ready \d+/);

    run.child.kill('SIGINT');
    await run.waitFor(/cleaning/);
    run.child.kill('SIGINT');
    await Bun.sleep(100);
    run.child.stdin.write('go\n');
    await run.child.stdin.flush();
    const exitCode = await run.child.exited;
    const printed = await run.rest();

    expect({
      exitCode,
      log: await logOf(log),
      cleanings: printed.match(/cleaning/g)?.length,
      toldToWait: /already stopping/.test(await new Response(run.child.stderr).text()),
    }).toEqual({ exitCode: 130, log: 'run ended\ncleaned\n', cleanings: 1, toldToWait: true });
  });
  it('cleans up and keeps its own exit code when it ends without a signal', async () => {
    const log = join(folder, 'log');
    const run = startRun(log, 'on its own');
    const leader = Number((await run.waitFor(/ready (\d+)/))?.[1]);

    const exitCode = await run.child.exited;

    expect({ exitCode, log: await logOf(log), groupAlive: groupAlive(leader) }).toEqual({
      exitCode: 1,
      log: 'run ended\ncleaned\n',
      groupAlive: false,
    });
  });
  it('exits 130 even when its cleanup fails', async () => {
    const run = startRun(join(folder, 'log'), 'failing');
    await run.waitFor(/ready \d+/);

    run.child.kill('SIGTERM');
    const exitCode = await run.child.exited;

    expect(exitCode).toBe(130);
  });
});
