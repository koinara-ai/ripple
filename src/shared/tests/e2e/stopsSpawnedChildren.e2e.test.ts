import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2eTimeoutMs } from './daemonProcess';

setDefaultTimeout(e2eTimeoutMs);

const repository = join(import.meta.dir, '..', '..', '..', '..');

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('A test run', () => {
  it('leaves no daemon running after a test fails, times out or never stops one it started', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ripple-pids-'));
    const pidsFile = join(scratch, 'pids');
    const run = Bun.spawn(
      [process.execPath, 'test', './src/shared/tests/e2e/fixtures/leftDaemons.fixture.ts'],
      {
        cwd: repository,
        env: { ...process.env, RIPPLE_PIDS_FILE: pidsFile },
        stdout: 'ignore',
        stderr: 'ignore',
      },
    );
    await run.exited;
    const pids = (await readFile(pidsFile, 'utf8')).trim().split('\n').map(Number);
    const running = pids.filter(isRunning);
    for (const pid of running) {
      process.kill(pid, 'SIGKILL');
    }
    await rm(scratch, { recursive: true, force: true });

    expect(pids).toHaveLength(3);
    expect(running).toEqual([]);
  });
});
