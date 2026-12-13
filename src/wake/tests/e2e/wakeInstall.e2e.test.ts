import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2eTimeoutMs, runRipple } from '@/shared/tests/e2e/daemonProcess';
import { version } from '../../../../package.json' with { type: 'json' };

setDefaultTimeout(e2eTimeoutMs);

const sourcePath = join(
  import.meta.dir,
  '..',
  '..',
  'infrastructure',
  'adapters',
  'omp',
  'ripple.ts',
);

describe('ripple wake install omp', () => {
  let home: string;
  let environment: Record<string, string>;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ripple-wake-install-'));
    // No daemon, and none of OMP's own folder variables from the host.
    environment = {
      HOME: home,
      RIPPLE_DATA_DIR: join(home, 'no-daemon'),
      RIPPLE_PORT: '1',
      PI_CODING_AGENT_DIR: '',
      PI_CONFIG_DIR: '',
    };
  });

  afterEach(async () => {
    await chmod(join(home, 'locked', 'extensions'), 0o755).catch(() => undefined);
    await rm(home, { recursive: true, force: true });
  });

  it("writes the extension into OMP's user agent folder under HOME by default", async () => {
    const result = await runRipple(['wake', 'install', 'omp'], environment);

    const path = join(home, '.omp', 'agent', 'extensions', 'ripple.ts');
    expect(result).toEqual({
      stdout: `Installed the ripple OMP extension ${version} at ${path}\n`,
      stderr: '',
      exitCode: 0,
    });
    expect(await readFile(path, 'utf8')).toBe(await readFile(sourcePath, 'utf8'));
  });

  it('writes the extension into the folder PI_CODING_AGENT_DIR names', async () => {
    const agentFolder = join(home, 'custom-agent');

    const result = await runRipple(['wake', 'install', 'omp'], {
      ...environment,
      PI_CODING_AGENT_DIR: agentFolder,
    });

    expect(result.exitCode).toBe(0);
    expect(await readFile(join(agentFolder, 'extensions', 'ripple.ts'), 'utf8')).toBe(
      await readFile(sourcePath, 'utf8'),
    );
  });

  it('writes into every --dir given, in order', async () => {
    const targets = [join(home, 'a'), join(home, 'project', '.omp')];

    const result = await runRipple(
      ['wake', 'install', 'omp', '--dir', targets[0] ?? '', '--dir', targets[1] ?? ''],
      environment,
    );

    const paths = targets.map((target) => join(target, 'extensions', 'ripple.ts'));
    expect(result.stdout).toBe(
      paths.map((path) => `Installed the ripple OMP extension ${version} at ${path}\n`).join(''),
    );
    const source = await readFile(sourcePath, 'utf8');
    expect(await Promise.all(paths.map((path) => readFile(path, 'utf8')))).toEqual([
      source,
      source,
    ]);
  });

  it('replaces an earlier install on a rerun', async () => {
    const path = join(home, 'a', 'extensions', 'ripple.ts');
    await mkdir(join(home, 'a', 'extensions'), { recursive: true });
    await writeFile(path, '// an older extension\n');

    const result = await runRipple(
      ['wake', 'install', 'omp', '--dir', join(home, 'a')],
      environment,
    );

    expect(result.exitCode).toBe(0);
    expect(await readFile(path, 'utf8')).toBe(await readFile(sourcePath, 'utf8'));
  });

  it('leaves the old extension whole and says why when it cannot write', async () => {
    const folder = join(home, 'locked');
    const path = join(folder, 'extensions', 'ripple.ts');
    await mkdir(join(folder, 'extensions'), { recursive: true });
    await writeFile(path, '// an older extension\n');
    await chmod(join(folder, 'extensions'), 0o555);

    const result = await runRipple(['wake', 'install', 'omp', '--dir', folder], environment);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(
      new RegExp(`^Cannot install the ripple OMP extension at ${path}: .+\\.\\n$`),
    );
    expect(await readFile(path, 'utf8')).toBe('// an older extension\n');
  });

  it('exits with a usage error that names what it accepts', async () => {
    const malformed = [
      ['wake'],
      ['wake', 'install'],
      ['wake', 'install', 'opencode'],
      ['wake', 'remove', 'omp'],
      ['wake', 'install', 'omp', 'extra'],
      ['wake', 'install', 'omp', '--bogus'],
      ['wake', 'install', 'omp', '--dir'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args, environment)));

    const usage = 'usage: ripple wake install omp [--dir <path>]...\n';
    expect(results).toEqual([
      { stdout: '', stderr: usage, exitCode: 2 },
      { stdout: '', stderr: usage, exitCode: 2 },
      { stdout: '', stderr: usage, exitCode: 2 },
      { stdout: '', stderr: usage, exitCode: 2 },
      {
        stdout: '',
        stderr: `Unexpected argument 'extra'. This command does not take positional arguments\n${usage}`,
        exitCode: 2,
      },
      { stdout: '', stderr: `Unknown option '--bogus'\n${usage}`, exitCode: 2 },
      { stdout: '', stderr: `Option '--dir <value>' argument missing\n${usage}`, exitCode: 2 },
    ]);
  });

  it('is listed in --help as the skill commands are', async () => {
    const result = await runRipple(['--help'], environment);

    expect(result.stdout).toContain(
      '  wake install omp [--dir <path>]...       install the OMP extension that wakes an idle OMP agent\n',
    );
  });
});
