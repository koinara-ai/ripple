import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scripts = join(import.meta.dir, '..');
const cli = join(scripts, 'pre-push-validate.ts');
const zero = '0'.repeat(40);

// The operator's git may be a wrapper that needs its HOME.
const home = process.env.HOME ?? tmpdir();

let root = '';

// Literals only, pinned to the scratch repository: nothing of the hook or the operator reaches it.
const environment = (): Record<string, string> => ({
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  HOME: home,
  GIT_DIR: join(root, '.git'),
  GIT_WORK_TREE: root,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Ada',
  GIT_AUTHOR_EMAIL: 'ada@example.com',
  GIT_COMMITTER_NAME: 'Ada',
  GIT_COMMITTER_EMAIL: 'ada@example.com',
});

const git = (...args: string[]): string => {
  const result = Bun.spawnSync(['git', ...args], { cwd: root, env: environment() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
};

const commitFile = async (content: string, message = 'change'): Promise<string> => {
  await writeFile(join(root, 'file.txt'), content);
  git('add', 'file.txt');
  git('commit', '--quiet', '--message', message);
  return git('rev-parse', 'HEAD');
};

const run = (args: string[], stdin = ''): { exitCode: number; stdout: string; stderr: string } => {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd: root,
    env: environment(),
    stdin: new TextEncoder().encode(stdin),
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

const push = (local: string, remote: string): string =>
  `refs/heads/topic ${local} refs/heads/topic ${remote}\n`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ripple-pre-push-'));
  Bun.spawnSync(['git', 'init', '--quiet', '--initial-branch=main', root], {
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: home,
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('The pre-push check', () => {
  it('does not skip a tree that never passed validate', async () => {
    const commit = await commitFile('one');

    expect(run(['check'], push(commit, zero)).exitCode).toBe(1);
  });

  it('skips a new ref, an update and a force push of a tree that passed', async () => {
    const first = await commitFile('one');
    run(['record']);
    git('commit', '--quiet', '--amend', '--message', 'reworded');
    const amended = git('rev-parse', 'HEAD');

    expect(run(['check'], push(first, zero)).exitCode).toBe(0);
    expect(run(['check'], push(amended, first)).exitCode).toBe(0);
    expect(run(['check'], push(first, amended)).exitCode).toBe(0);
  });

  it('validates again once the tree changes', async () => {
    await commitFile('one');
    run(['record']);
    const changed = await commitFile('two');

    expect(run(['check'], push(changed, zero)).exitCode).toBe(1);
  });

  it('does not skip a push that sends one tree that passed and one that did not', async () => {
    const passed = await commitFile('one');
    run(['record']);
    const changed = await commitFile('two');
    const updates = `${push(passed, zero)}refs/heads/other ${changed} refs/heads/other ${zero}\n`;

    expect(run(['check'], updates).exitCode).toBe(1);
  });

  it('does not skip a commit this clone does not have', () => {
    expect(run(['check'], push('f'.repeat(40), zero)).exitCode).toBe(1);
  });
});

describe('The pre-push record', () => {
  it('stamps nothing while the checkout holds uncommitted changes', async () => {
    const commit = await commitFile('one');
    await writeFile(join(root, 'file.txt'), 'dirty');

    run(['record']);

    expect(run(['check'], push(commit, zero)).exitCode).toBe(1);
  });
});

describe('The pre-push report', () => {
  it('names the failing tests and the counts of a validate log', async () => {
    const log = join(root, 'validate.log');
    await writeFile(log, '(fail) The hook > breaks [2.00ms]\n 3 pass\n 1 fail\n');

    const report = run(['report', log]);

    expect(report.stderr).toContain('Failing tests:\n  The hook > breaks');
    expect(report.stdout).toBe(' 3 pass\n 1 fail\n');
  });
});

describe('The hook command without git variables', () => {
  it('sees no GIT_* variable, whatever its caller holds', () => {
    const result = Bun.spawnSync(['sh', join(scripts, 'without-git-env.sh'), 'env'], {
      env: {
        PATH: environment().PATH,
        GIT_DIR: '/decoy',
        GIT_INDEX_FILE: '/decoy/index',
        KEPT: 'yes',
      },
    });

    const names = result.stdout
      .toString()
      .split('\n')
      .map((line) => line.split('=')[0]);
    expect(names).toContain('KEPT');
    expect(names.filter((name) => name?.startsWith('GIT_'))).toEqual([]);
  });
});
