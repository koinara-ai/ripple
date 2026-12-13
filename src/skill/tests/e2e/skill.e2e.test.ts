import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { version } from '../../../../package.json' with { type: 'json' };

setDefaultTimeout(e2eTimeoutMs);

const skillPath = join(import.meta.dir, '..', '..', '..', '..', 'skills', 'ripple', 'SKILL.md');

// The tools table is the one under "Reaching the tools"; other tables list kinds and codes.
const toolsNamedBySkill = (skill: string) => {
  const section = skill.split('## Reaching the tools')[1]?.split('\n## ')[0] ?? '';
  return [...section.matchAll(/^\| `([a-z]+)` \| /gm)]
    .map((match) => match[1])
    .filter((name) => name !== undefined);
};

describe('ripple skill', () => {
  let directory: string;
  let noDaemon: Record<string, string>;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-skill-e2e-'));
    noDaemon = { RIPPLE_DATA_DIR: join(directory, 'no-daemon'), RIPPLE_PORT: '1' };
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('prints the skill of this binary, byte for byte, without a daemon', async () => {
    const result = await runRipple(['skill', 'print'], noDaemon);

    expect(result).toEqual({ stdout: await readFile(skillPath, 'utf8'), stderr: '', exitCode: 0 });
  });

  it('installs into every --dir given, in order, printing each path with the version', async () => {
    const targets = [join(directory, 'a'), join(directory, 'b')];

    const result = await runRipple(
      ['skill', 'install', '--dir', targets[0] ?? '', '--dir', targets[1] ?? ''],
      noDaemon,
    );

    const paths = targets.map((target) => join(target, 'ripple', 'SKILL.md'));
    expect(result).toEqual({
      stdout: paths.map((path) => `Installed the ripple skill ${version} at ${path}\n`).join(''),
      stderr: '',
      exitCode: 0,
    });
    const skill = await readFile(skillPath, 'utf8');
    expect(await Promise.all(paths.map((path) => readFile(path, 'utf8')))).toEqual([skill, skill]);
  });

  it('installs into the user skill folders under HOME by default', async () => {
    const result = await runRipple(['skill', 'install'], { ...noDaemon, HOME: directory });

    expect(result.exitCode).toBe(0);
    expect(await readFile(join(directory, '.agents', 'skills', 'ripple', 'SKILL.md'), 'utf8')).toBe(
      await readFile(skillPath, 'utf8'),
    );
    expect(await readFile(join(directory, '.claude', 'skills', 'ripple', 'SKILL.md'), 'utf8')).toBe(
      await readFile(skillPath, 'utf8'),
    );
  });

  it('exits with a usage error for malformed skill commands', async () => {
    const malformed = [
      ['skill'],
      ['skill', 'publish'],
      ['skill', 'print', 'extra'],
      ['skill', 'install', '--bogus'],
      ['skill', 'install', 'extra'],
      ['skill', 'install', '--dir'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args, noDaemon)));

    const both = 'usage: ripple skill install [--dir <path>]...\n       ripple skill print\n';
    const install = 'usage: ripple skill install [--dir <path>]...\n';
    expect(results).toEqual([
      { stdout: '', stderr: both, exitCode: 2 },
      { stdout: '', stderr: both, exitCode: 2 },
      { stdout: '', stderr: 'usage: ripple skill print\n', exitCode: 2 },
      { stdout: '', stderr: `Unknown option '--bogus'\n${install}`, exitCode: 2 },
      {
        stdout: '',
        stderr: `Unexpected argument 'extra'. This command does not take positional arguments\n${install}`,
        exitCode: 2,
      },
      { stdout: '', stderr: `Option '--dir <value>' argument missing\n${install}`, exitCode: 2 },
    ]);
  });
});

describe('The tools the skill names', () => {
  let daemon: RunningDaemon;
  let client: Client;

  beforeAll(async () => {
    daemon = await startDaemon();
    const token = (
      await runRipple(['agent', 'add', 'reader'], operatorEnvironment(daemon))
    ).stdout.trim();
    client = await connectAgent(daemon, token, 'modern');
  });

  afterAll(async () => {
    await client.close();
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('are exactly the tools the daemon registers', async () => {
    const { tools } = await client.listTools();

    const registered = tools.map((tool) => tool.name).toSorted();

    expect(toolsNamedBySkill(await readFile(skillPath, 'utf8')).toSorted()).toEqual(registered);
  });
});
