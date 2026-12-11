import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { stopProcessesUnder } from '../herdr';

const isRunning = (child: Subprocess) => child.exitCode === null && child.signalCode === null;

// The sweep reads each process's environment with macOS's `ps -E`, which Linux's procps lacks.
describe.skipIf(process.platform !== 'darwin')('The last sweep of a Herdr run', () => {
  let folder: string;
  let started: Subprocess[];

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-sweep-'));
    await mkdir(join(folder, 'bin'));
    // A link, not a copy: macOS kills a copied system binary at launch. Run through the link, the
    // program's command line starts in the folder.
    await symlink('/bin/sleep', join(folder, 'bin', 'sleep'));
    started = [];
  });

  afterEach(async () => {
    for (const child of started) {
      child.kill('SIGKILL');
    }
    await rm(folder, { recursive: true, force: true });
  });

  it("stops a program run from the run's folder, and spares one that only names a file in it", async () => {
    const detached = Bun.spawn([join(folder, 'bin', 'sleep'), '5']);
    const paneCopy = join(folder, 'builder.pane.txt');
    await writeFile(paneCopy, 'a pane\n');
    // Ends on its own within 5 s; the trailing `:` keeps sh from handing its place to sleep, so the
    // file it names stays on its command line, as a viewer's would.
    const viewer = Bun.spawn(['/bin/sh', '-c', 'sleep 5; :', paneCopy]);
    started.push(detached, viewer);
    const commandLine = (pid: number) =>
      Bun.spawnSync(['ps', '-o', 'command=', '-p', String(pid)]).stdout.toString();
    expect([commandLine(viewer.pid), commandLine(detached.pid)]).toEqual([
      expect.stringContaining(folder),
      expect.stringContaining(`${folder}/bin/sleep`),
    ]);

    await stopProcessesUnder([folder]);
    await Promise.race([detached.exited, Bun.sleep(2000)]);

    expect([isRunning(detached), isRunning(viewer)]).toEqual([false, true]);
  });
  it("stops a daemon an agent detached, whose environment holds the run's config folder", async () => {
    // Bun, not a system binary: macOS shows no other process the environment of a system binary.
    const worker = Bun.spawn([process.execPath, '-e', 'await Bun.sleep(5000)'], {
      env: { PATH: '/usr/bin:/bin', XDG_CONFIG_HOME: join(folder, 'harness-config') },
    });
    started.push(worker);

    await stopProcessesUnder([folder]);
    await Promise.race([worker.exited, Bun.sleep(2000)]);

    expect(isRunning(worker)).toBe(false);
  });
});
