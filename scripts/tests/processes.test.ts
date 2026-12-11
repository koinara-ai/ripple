import { describe, expect, it } from 'bun:test';
import { isIndexLocked, isolatedGitEnvironment, retryWhileIndexLocked } from '../processes';

const isolation = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_COUNT: '5',
  GIT_CONFIG_KEY_0: 'user.useConfigOnly',
  GIT_CONFIG_VALUE_0: 'true',
  GIT_CONFIG_KEY_1: 'user.name',
  GIT_CONFIG_VALUE_1: 'ripple-eval',
  GIT_CONFIG_KEY_2: 'user.email',
  GIT_CONFIG_VALUE_2: 'ripple@example.invalid',
  GIT_CONFIG_KEY_3: 'core.excludesFile',
  GIT_CONFIG_VALUE_3: '/dev/null',
  GIT_CONFIG_KEY_4: 'core.attributesFile',
  GIT_CONFIG_VALUE_4: '/dev/null',
};

describe("The run's own git", () => {
  it("keeps the parent's environment, drops the operator's git configuration and commits as ripple-eval", () => {
    const environment = isolatedGitEnvironment({ PATH: '/usr/bin', HOME: '/home/ada' });

    expect(environment).toEqual({ PATH: '/usr/bin', HOME: '/home/ada', ...isolation });
  });
});

describe("The run's own git, started from a git hook", () => {
  it('drops the git variables a hook sets, so it never works on the repository the hook runs in', () => {
    const parent = {
      PATH: '/usr/bin',
      GIT_DIR: '/repo/.git/worktrees/branch',
      GIT_WORK_TREE: '/repo',
      GIT_INDEX_FILE: '/repo/.git/index',
      GIT_COMMON_DIR: '/repo/.git',
    };

    const environment = isolatedGitEnvironment(parent);

    expect(environment).toEqual({ PATH: '/usr/bin', ...isolation });
  });
});

describe("The run's git against a session's", () => {
  it("waits for a session's git that holds the index, and for nothing else", () => {
    const locked = "fatal: Unable to create '/run/ws/.git/index.lock': File exists.";

    const decisions = [isIndexLocked(locked), isIndexLocked('fatal: not a git repository')];

    expect(decisions).toEqual([true, false]);
  });
});

const locked = {
  exitCode: 128,
  stdout: '',
  stderr: "fatal: Unable to create '.git/index.lock': File exists.",
};
const done = { exitCode: 0, stdout: '', stderr: '' };

const scripted = (results: { exitCode: number; stdout: string; stderr: string }[]) => {
  let calls = 0;
  const attempt = async () => {
    const result = results[Math.min(calls, results.length - 1)] ?? done;
    calls += 1;
    return result;
  };
  return { attempt, calls: () => calls };
};

describe('A git command against a session holding the index', () => {
  const policy = { attempts: 3, pause: async () => {} };

  it("is retried while a session's git holds the index", async () => {
    const command = scripted([locked, locked, done]);

    await retryWhileIndexLocked(command.attempt, policy, 'git commit');

    expect(command.calls()).toBe(3);
  });
  it('gives up after its last attempt, naming the lock', async () => {
    const command = scripted([locked]);

    const failure = retryWhileIndexLocked(command.attempt, policy, 'git commit');

    await expect(failure).rejects.toThrow(/after 3 attempts: .*index\.lock/);
    expect(command.calls()).toBe(3);
  });
  it('fails at once on any other git error', async () => {
    const command = scripted([
      { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' },
    ]);

    const failure = retryWhileIndexLocked(command.attempt, policy, 'git commit');

    await expect(failure).rejects.toThrow(/after 1 attempts: fatal: not a git repository/);
    expect(command.calls()).toBe(1);
  });
  it('pauses between its attempts, never after the last', async () => {
    const steps: string[] = [];
    const command = scripted([locked, locked, done]);
    const attempt = () => {
      steps.push('attempt');
      return command.attempt();
    };

    await retryWhileIndexLocked(
      attempt,
      {
        attempts: 3,
        pause: async () => {
          steps.push('pause');
        },
      },
      'git commit',
    );

    expect(steps).toEqual(['attempt', 'pause', 'attempt', 'pause', 'attempt']);
  });
});
