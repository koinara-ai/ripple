import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '..', 'host-lock.sh');

let root = '';
let lock = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ripple-host-lock-'));
  lock = join(root, 'validate.lock');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const run = (...command: string[]) =>
  Bun.spawn(['sh', script, lock, ...command], { stdout: 'pipe', stderr: 'pipe' });

describe('host-lock.sh', () => {
  it('runs the command, passes its exit code through and releases the lock', async () => {
    const failing = run('sh', '-c', 'exit 7');

    expect(await failing.exited).toBe(7);
    expect(await Bun.file(join(lock, 'pid')).exists()).toBe(false);
  });

  it('makes a second run wait until the first one ends', async () => {
    const log = join(root, 'log');
    const first = run('sh', '-c', `echo first-start >> ${log}; sleep 1; echo first-end >> ${log}`);
    while (!(await Bun.file(log).exists())) await Bun.sleep(20);
    const second = run('sh', '-c', `echo second >> ${log}`);

    expect([await first.exited, await second.exited]).toEqual([0, 0]);
    expect((await readFile(log, 'utf8')).split('\n')).toEqual([
      'first-start',
      'first-end',
      'second',
      '',
    ]);
  });

  it('takes over a lock whose holder is gone', async () => {
    const gone = Bun.spawn(['true']);
    await gone.exited;
    await mkdir(lock);
    await writeFile(join(lock, 'pid'), `${gone.pid}\n`);

    expect(await run('true').exited).toBe(0);
  });
});
