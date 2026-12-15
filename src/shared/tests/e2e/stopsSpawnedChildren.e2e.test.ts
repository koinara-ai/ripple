import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { existsSync } from 'node:fs';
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
  it('leaves no daemon running and no data directory after a test fails, times out or never cleans up', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ripple-pids-'));
    const pidsFile = join(scratch, 'pids');
    const directoriesFile = join(scratch, 'directories');
    const run = Bun.spawn(
      [process.execPath, 'test', './src/shared/tests/e2e/fixtures/leftDaemons.fixture.ts'],
      {
        cwd: repository,
        env: {
          ...process.env,
          RIPPLE_PIDS_FILE: pidsFile,
          RIPPLE_DIRECTORIES_FILE: directoriesFile,
        },
        stdout: 'ignore',
        stderr: 'ignore',
      },
    );
    await run.exited;
    const pids = (await readFile(pidsFile, 'utf8')).trim().split('\n').map(Number);
    const directories = (await readFile(directoriesFile, 'utf8')).trim().split('\n');
    const left = directories.filter(existsSync);
    const running = pids.filter(isRunning);
    for (const pid of running) {
      process.kill(pid, 'SIGKILL');
    }
    await Promise.all(left.map((directory) => rm(directory, { recursive: true, force: true })));
    await rm(scratch, { recursive: true, force: true });

    expect(pids).toHaveLength(6);
    expect(directories).toHaveLength(6);
    expect(running).toEqual([]);
    expect(left).toEqual([]);
  });
});
