import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const script = join(import.meta.dir, '..', 'check-commits.ts');
const productHint =
  '  - feat, fix, perf and breaking changes must change the product (src/ outside tests, skills/, package.json, bun.lock, .bun-version, tsconfig.json or scripts/build-release.ts): use refactor, test, docs, chore, build or ci, without a breaking mark';

// A scratch repository, cut off from the repository and the git hook that may be running these tests,
// and, once it exists, pinned to its own folder: a git that loses its folder fails instead of falling
// back to the real repository.
let repositoryReady = false;
const pinned = (): Record<string, string> => ({ GIT_DIR: join(root, '.git'), GIT_WORK_TREE: root });

const isolated = (): Record<string, string> => {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => !entry[0].startsWith('GIT_') && entry[1] !== undefined,
  );
  return {
    ...Object.fromEntries(inherited),
    ...(repositoryReady ? pinned() : {}),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Ada',
    GIT_AUTHOR_EMAIL: 'ada@example.com',
    GIT_COMMITTER_NAME: 'Ada',
    GIT_COMMITTER_EMAIL: 'ada@example.com',
  };
};

const productFile = 'src/messaging/domain/entities/Message.ts';
let root = '';

const git = (...args: string[]): string => {
  const result = Bun.spawnSync(['git', ...args], { cwd: root, env: isolated() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
};

const stage = async (path: string): Promise<void> => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), `${path}\n`);
  git('add', path);
};

const commitChange = async (path: string, message: string): Promise<void> => {
  await stage(path);
  git('commit', '--quiet', '--message', message);
};

const stageMoveOutOfSrc = async (): Promise<void> => {
  await mkdir(join(root, 'scripts'));
  git('mv', productFile, 'scripts/Message.ts');
};

// The repository's own commit-msg hook, pointed at this checkout's check.
const installCommitMsgHook = async (): Promise<void> => {
  const hook = await readFile(join(import.meta.dir, '..', '..', '.githooks', 'commit-msg'), 'utf8');
  const command = 'bun scripts/check-commits.ts';
  if (!hook.includes(command)) {
    throw new Error(`the commit-msg hook no longer runs ${command}`);
  }
  const hooks = join(root, '.git', 'ripple-hooks');
  await mkdir(hooks);
  const pointed = hook.replaceAll(command, `"${process.execPath}" "${script}"`);
  await writeFile(join(hooks, 'commit-msg'), pointed, { mode: 0o755 });
  git('config', 'core.hooksPath', hooks);
};

const check = (...args: string[]): { exitCode: number; stderr: string } => {
  const result = Bun.spawnSync([process.execPath, script, ...args], { cwd: root, env: isolated() });
  return { exitCode: result.exitCode, stderr: result.stderr.toString() };
};

const checkInHook = async (
  message: string,
  ...options: string[]
): Promise<{ exitCode: number; stderr: string }> => {
  const messageFile = join(root, '.git', 'COMMIT_EDITMSG');
  await writeFile(messageFile, `${message}\n`);
  return check('--file', messageFile, ...options);
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ripple-commits-'));
  git('init', '--quiet', '--initial-branch=main');
  repositoryReady = true;
  await stage('README.md');
  git('commit', '--quiet', '--message', 'docs: start');
});

afterEach(async () => {
  repositoryReady = false;
  await rm(root, { recursive: true, force: true });
});

describe('The commit check', () => {
  it('refuses in the hook a feat whose staged files are only scripts', async () => {
    await stage('scripts/labels.ts');

    const result = await checkInHook('feat: add label script');

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(productHint);
  });
  it('measures an amend from the parent of the amended commit', async () => {
    await commitChange(productFile, 'feat(messaging): add a reply');
    await stage('scripts/labels.ts');

    const result = await checkInHook('feat(messaging): add a reply', '--amend');

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('accepts an amend that adds a script to a feat that changed src', async () => {
    await installCommitMsgHook();
    await commitChange(productFile, 'feat(messaging): add a reply');
    await stage('scripts/labels.ts');

    git('commit', '--quiet', '--amend', '--no-edit');

    expect(git('show', '--name-only', '--format=', 'HEAD').split('\n')).toEqual([
      'scripts/labels.ts',
      productFile,
    ]);
  });
  it('refuses in the hook an empty feat, as CI does', async () => {
    expect(git('diff', '--cached', '--name-only')).toBe('');

    const result = await checkInHook('feat: add label script');

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(productHint);
  });
  it('measures an amend of the first commit from nothing', async () => {
    expect(git('rev-list', '--count', 'HEAD')).toBe('1');
    await stage(productFile);

    const result = await checkInHook('feat: start with a reply', '--amend');

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('refuses to check a title without the files of its pull request', () => {
    const result = check('--title', 'feat: add label script');

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toStartWith('usage: ');
  });
  it('counts a non-ASCII path under src/ as product in the hook', async () => {
    await stage('src/messaging/naïve.ts');

    const result = await checkInHook('feat(messaging): add a reply');

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('counts a non-ASCII path under src/ as product in a range', async () => {
    const base = git('rev-parse', 'HEAD');
    await commitChange('src/messaging/naïve.ts', 'feat(messaging): add a reply');

    const result = check('--range', `${base}..HEAD`);

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('counts a non-ASCII path under src/ as product in a title', async () => {
    git('switch', '--quiet', '--create', 'pull-request');
    await commitChange('src/messaging/naïve.ts', 'chore: add a reply');

    const result = check(
      '--title',
      'feat(messaging): add a reply',
      '--diff',
      'main...pull-request',
    );

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('checks each commit of a range against its own files', async () => {
    const base = git('rev-parse', 'HEAD');
    await commitChange(productFile, 'feat(messaging): add a reply');
    await commitChange('scripts/labels.ts', 'feat: add label script');
    const tip = git('rev-parse', '--short', 'HEAD');

    const result = check('--range', `${base}..HEAD`);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`${tip} feat: add label script\n${productHint}\n`);
    expect(result.stderr).not.toContain('feat(messaging): add a reply');
  });
  it('refuses a feat title when the pull request changes no product file', async () => {
    git('switch', '--quiet', '--create', 'pull-request');
    await commitChange('scripts/labels.ts', 'chore: add label script');
    git('switch', '--quiet', 'main');
    await commitChange(productFile, 'feat(messaging): add a reply');

    const result = check('--title', 'feat: add label script', '--diff', 'main...pull-request');

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`title "feat: add label script"\n${productHint}\n`);
  });
  it('lets --dependabot keep the description of a range and a title, and nothing else', async () => {
    const base = git('rev-parse', 'HEAD');
    await commitChange('.github/dependabot.yml', 'ci: Bump an action from 1 to 2');

    expect(check('--range', `${base}..HEAD`).exitCode).toBe(1);
    expect(check('--range', `${base}..HEAD`, '--dependabot').exitCode).toBe(0);
    expect(check('--title', 'ci: Bump an action', '--diff', `${base}...HEAD`).exitCode).toBe(1);
    expect(
      check('--title', 'ci: Bump an action', '--diff', `${base}...HEAD`, '--dependabot').exitCode,
    ).toBe(0);
    expect(
      check('--title', 'feat: Bump an action', '--diff', `${base}...HEAD`, '--dependabot').exitCode,
    ).toBe(1);
  });
  it('refuses a title in the revert header git writes', async () => {
    git('switch', '--quiet', '--create', 'pull-request');
    await commitChange(productFile, 'revert: feat(messaging): add a reply');

    const result = check('--title', 'Revert "feat: add search"', '--diff', 'main...pull-request');

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      'title "Revert "feat: add search""\n  - the header must read <type>(<scope>): <description>',
    );
  });
  it('counts a file moved out of src/ as a product change', async () => {
    await commitChange(productFile, 'feat(messaging): add a reply');
    await stageMoveOutOfSrc();

    const result = await checkInHook('fix(messaging): drop the reply');

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('counts a file moved out of src/ in the commits of a range', async () => {
    await commitChange(productFile, 'feat(messaging): add a reply');
    const base = git('rev-parse', 'HEAD');
    await stageMoveOutOfSrc();
    git('commit', '--quiet', '--message', 'fix(messaging): drop the reply');

    const result = check('--range', `${base}..HEAD`);

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
  it('counts a file moved out of src/ in the files of a pull request', async () => {
    await commitChange(productFile, 'feat(messaging): add a reply');
    git('switch', '--quiet', '--create', 'pull-request');
    await stageMoveOutOfSrc();
    git('commit', '--quiet', '--message', 'chore: move the reply');

    const result = check(
      '--title',
      'fix(messaging): drop the reply',
      '--diff',
      'main...pull-request',
    );

    expect(result).toEqual({ exitCode: 0, stderr: '' });
  });
});
