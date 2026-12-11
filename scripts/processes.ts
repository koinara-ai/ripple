// Running commands for the scripts that drive real harness runs: a command's output and exit code,
// and the few git commands they share.

import { join } from 'node:path';

export type CommandResult = { stdout: string; stderr: string; exitCode: number };

// `env` adds to the parent's environment; `environment` replaces it, for a command that must see only
// what a harness session sees.
type RunOptions = {
  cwd?: string;
  env?: Record<string, string>;
  environment?: Record<string, string | undefined>;
  // A command still running after this long is killed, and its run ends with no exit code of 0.
  timeoutMilliseconds?: number;
};

export const run = async (command: string[], options: RunOptions = {}) => {
  const child = Bun.spawn(command, {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    env: options.environment ?? { ...process.env, ...options.env },
    ...(options.timeoutMilliseconds === undefined
      ? {}
      : { timeout: options.timeoutMilliseconds, killSignal: 'SIGKILL' }),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode } satisfies CommandResult;
};

export const runOrThrow = async (command: string[], options: RunOptions = {}) => {
  const result = await run(command, options);
  if (result.exitCode !== 0) {
    throw new Error(`${command.join(' ')} exited ${result.exitCode}: ${result.stderr}`);
  }
  return result;
};

// A worktree and the main checkout share git's common directory, the main checkout's .git.
export const gitCommonDirectory = async (root: string) =>
  (
    await runOrThrow(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: root,
    })
  ).stdout.trim();

// A run's workspace never sees the operator's own git configuration: no identity, hook, signing key,
// ignore file, attributes or template of theirs, for the run's own git and for a session's. Without
// a configured identity git would guess one from the account, the operator's real name included, so
// it commits as ripple-eval and never guesses.
const gitSettings = [
  ['user.useConfigOnly', 'true'],
  ['user.name', 'ripple-eval'],
  ['user.email', 'ripple@example.invalid'],
  ['core.excludesFile', '/dev/null'],
  ['core.attributesFile', '/dev/null'],
] as const;

export const gitIsolation: Record<string, string> = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_COUNT: String(gitSettings.length),
  ...Object.fromEntries(
    gitSettings.flatMap(([key, value], index) => [
      [`GIT_CONFIG_KEY_${index}`, key],
      [`GIT_CONFIG_VALUE_${index}`, value],
    ]),
  ),
};

// A git hook sets GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and more for the repository it runs in: a
// run started from one, such as the tests in a pre-push hook, would otherwise work on that repository
// instead of its own folder. None of them is inherited.
export const isolatedGitEnvironment = (
  parent: Record<string, string | undefined>,
): Record<string, string | undefined> => ({
  ...Object.fromEntries(Object.entries(parent).filter(([name]) => !name.startsWith('GIT_'))),
  ...gitIsolation,
});

// A session's own git can hold the index while the run's git wants it.
export const isIndexLocked = (stderr: string) => stderr.includes('index.lock');

// How often a git command is tried, and the wait between two of its attempts.
export type RetryPolicy = { attempts: number; pause: () => Promise<void> };

// A git command runs again while a session's own git holds the index, up to the policy's attempts.
export const retryWhileIndexLocked = async (
  attempt: () => Promise<CommandResult>,
  policy: RetryPolicy,
  command: string,
): Promise<void> => {
  for (let tried = 1; ; tried += 1) {
    const result = await attempt();
    if (result.exitCode === 0) {
      return;
    }
    if (!isIndexLocked(result.stderr) || tried === policy.attempts) {
      throw new Error(
        `${command} exited ${result.exitCode} after ${tried} attempts: ${result.stderr}`,
      );
    }
    await policy.pause();
  }
};

// Each git command is pinned to its workspace: it never looks for a repository above it, nor works on
// one a hook named.
const runGit = (workspace: string, command: string[]) =>
  retryWhileIndexLocked(
    () =>
      run(command, {
        cwd: workspace,
        environment: {
          ...isolatedGitEnvironment(process.env),
          GIT_DIR: join(workspace, '.git'),
          GIT_WORK_TREE: workspace,
        },
      }),
    { attempts: 20, pause: () => Bun.sleep(250) },
    command.join(' '),
  );

// On main, the branch a scripted peer names when it reports a commit.
export const startRepository = async (workspace: string) => {
  await runGit(workspace, ['git', 'init', '-q', '-b', 'main']);
};

type Commit = { workspace: string; author: string; message: string; files: string[] };

// Commits only the files named, as an author of the run's choosing: never what a session is writing
// or has staged beside them, nor a harness's configuration, which holds a token. Files that did not
// change, or no files at all, make an empty commit instead of a failure.
export const commitFiles = async (commit: Commit) => {
  if (commit.files.length > 0) {
    await runGit(commit.workspace, ['git', 'add', '--', ...commit.files]);
  }
  await runGit(commit.workspace, [
    'git',
    '-c',
    `user.name=${commit.author}`,
    '-c',
    'user.email=ripple@example.invalid',
    'commit',
    '-q',
    '--allow-empty',
    '--only',
    '-m',
    commit.message,
    ...(commit.files.length > 0 ? ['--', ...commit.files] : []),
  ]);
};
