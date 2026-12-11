import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isolatedGitEnvironment } from '../processes';

// Safety first: no git in these tests can reach the repository that runs them, even when the code
// under test regresses. The tests' own git runs with an environment of literals, pinned to one
// repository, and never through the code under test. The run's git runs only in a child that sees
// nothing but a hostile environment, the one a pre-push hook and an operator's account would give
// it: the hook's repository (a decoy) in GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE, and a global
// config that names the operator and runs a hook leaving a marker.

// Picked one by one, never spread: the operator's git may be a wrapper that needs its HOME, while
// GIT_CONFIG_GLOBAL keeps git itself from reading anything there.
const path = process.env.PATH ?? '/usr/bin:/bin';
const home = process.env.HOME ?? tmpdir();

const gitWith = async (
  cwd: string,
  environment: Record<string, string | undefined>,
  args: string[],
) => {
  const child = Bun.spawn(['git', ...args], {
    cwd,
    env: environment,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} exited ${exitCode}: ${stderr}`);
  }
  return stdout.trim();
};

const ownGit = (repository: string, ...args: string[]) =>
  gitWith(
    repository,
    {
      PATH: path,
      HOME: home,
      GIT_DIR: join(repository, '.git'),
      GIT_WORK_TREE: repository,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    args,
  );

type Call =
  | { name: 'startRepository'; workspace: string }
  | {
      name: 'commitFiles';
      commit: { workspace: string; author: string; message: string; files: string[] };
    };

const childSource = `
import { commitFiles, startRepository } from '${join(import.meta.dir, '..', 'processes.ts')}';
for (const call of JSON.parse(process.env.CALLS)) {
  if (call.name === 'startRepository') await startRepository(call.workspace);
  else await commitFiles(call.commit);
}
`;

describe("The run's own git", () => {
  let folder = '';
  let workspace = '';
  let decoy = '';
  let hostile: Record<string, string> = {};
  const marker = () => join(folder, 'operator-hook-ran');

  const runGitCalls = async (...calls: Call[]) => {
    const child = Bun.spawn([process.execPath, '-e', childSource], {
      env: { ...hostile, CALLS: JSON.stringify(calls) },
      stdout: 'ignore',
      stderr: 'pipe',
    });
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    if (exitCode !== 0) {
      throw new Error(`the run's git exited ${exitCode}: ${stderr}`);
    }
  };

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-git-'));
    workspace = join(folder, 'workspace');
    decoy = join(folder, 'decoy');
    const hooks = join(folder, 'hooks');
    await mkdir(workspace);
    await mkdir(decoy);
    await mkdir(hooks);
    await ownGit(decoy, 'init', '-q', '-b', 'decoy');
    for (const hook of ['pre-commit', 'post-commit']) {
      await writeFile(join(hooks, hook), `#!/bin/sh\necho ${hook} >> '${marker()}'\n`, {
        mode: 0o755,
      });
    }
    const operatorConfig = join(folder, 'operator.gitconfig');
    await writeFile(
      operatorConfig,
      `[user]\n\tname = Operator\n\temail = operator@example.invalid\n[core]\n\thooksPath = ${hooks}\n`,
    );
    hostile = {
      PATH: path,
      HOME: home,
      GIT_DIR: join(decoy, '.git'),
      GIT_WORK_TREE: decoy,
      GIT_INDEX_FILE: join(decoy, '.git', 'index'),
      GIT_CONFIG_GLOBAL: operatorConfig,
    };
  });
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('commits as ripple-eval, never as the operator its account would name', async () => {
    await ownGit(workspace, 'init', '-q');

    const identity = await gitWith(workspace, isolatedGitEnvironment(hostile), [
      'var',
      'GIT_COMMITTER_IDENT',
    ]);

    expect(identity.replace(/ \d+ [+-]\d{4}$/, '')).toBe('ripple-eval <ripple@example.invalid>');
  });
  it('starts a repository on main', async () => {
    await runGitCalls(
      { name: 'startRepository', workspace },
      {
        name: 'commitFiles',
        commit: { workspace, author: 'ripple', message: 'chore: start', files: [] },
      },
    );

    expect(await ownGit(workspace, 'branch', '--show-current')).toBe('main');
  });
  it('commits only the files named, even when a session staged others', async () => {
    await runGitCalls({ name: 'startRepository', workspace });
    await writeFile(join(workspace, 'work.ts'), 'export const work = 1;\n');
    await writeFile(join(workspace, 'opencode.json'), '{"token":"secret"}\n');
    await ownGit(workspace, 'add', '-A');

    await runGitCalls({
      name: 'commitFiles',
      commit: { workspace, author: 'builder', message: 'feat: work', files: ['work.ts'] },
    });

    expect(await ownGit(workspace, 'show', '--name-only', '--format=', 'HEAD')).toBe('work.ts');
  });
  it('makes an empty commit when no file is named, even when a session staged others', async () => {
    await runGitCalls({ name: 'startRepository', workspace });
    await writeFile(join(workspace, 'opencode.json'), '{"token":"secret"}\n');
    await ownGit(workspace, 'add', '-A');

    await runGitCalls({
      name: 'commitFiles',
      commit: { workspace, author: 'ripple', message: 'chore: start', files: [] },
    });

    expect({
      committed: await ownGit(workspace, 'show', '--name-only', '--format=', 'HEAD'),
      stillStaged: await ownGit(workspace, 'diff', '--cached', '--name-only'),
    }).toEqual({ committed: '', stillStaged: 'opencode.json' });
  });
  it('keeps out of the repository, the index and the settings a hook and an account name', async () => {
    await writeFile(join(workspace, 'work.ts'), 'export const work = 1;\n');

    await runGitCalls(
      { name: 'startRepository', workspace },
      {
        name: 'commitFiles',
        commit: { workspace, author: 'builder', message: 'feat: work', files: ['work.ts'] },
      },
    );

    expect({
      decoyCommits: await ownGit(decoy, 'rev-list', '--all', '--count'),
      decoyBare: await ownGit(decoy, 'rev-parse', '--is-bare-repository'),
      decoyIndex: existsSync(join(decoy, '.git', 'index')),
      operatorHookRan: existsSync(marker()),
      branch: await ownGit(workspace, 'branch', '--show-current'),
      committed: await ownGit(workspace, 'log', '--format=%s by %cn <%ce>'),
    }).toEqual({
      decoyCommits: '0',
      decoyBare: 'false',
      decoyIndex: false,
      operatorHookRan: false,
      branch: 'main',
      committed: 'feat: work by builder <ripple@example.invalid>',
    });
  });
});
