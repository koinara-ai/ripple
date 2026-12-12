import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '..', 'scan-secrets.ts');
const zero = '0'.repeat(40);
const neverFetched = 'f'.repeat(40);
// Built at run time, so this file never holds a token itself.
const agentToken = ['rpl', 'A'.repeat(43)].join('_');
const leaked = /leaks found: [1-9]/;

// A scratch repository, cut off from the repository and the git hook that may be running these tests,
// and, once it exists, pinned to its own folder: a git that loses its folder fails instead of falling
// back to the real repository.
let repositoryReady = false;
const pinned = (): Record<string, string> => ({
  GIT_DIR: join(root, 'work', '.git'),
  GIT_WORK_TREE: join(root, 'work'),
});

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

let root = '';

const gitIn = (cwd: string, ...args: string[]): string => {
  const result = Bun.spawnSync(['git', ...args], { cwd, env: isolated() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
};

const git = (...args: string[]): string => gitIn(join(root, 'work'), ...args);

const commitFile = async (path: string, content: string): Promise<string> => {
  await writeFile(join(root, 'work', path), content);
  git('add', path);
  git('commit', '--quiet', '--message', `add ${path}`);
  return git('rev-parse', 'HEAD');
};

type Scan = { exitCode: number; output: string };

const scan = (args: string[], updates = '', env = isolated()): Scan => {
  const result = Bun.spawnSync([process.execPath, script, ...args], {
    cwd: join(root, 'work'),
    env,
    stdin: new TextEncoder().encode(updates),
  });
  return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` };
};

const scanPush = (updates: string): Scan => scan(['pushed', 'origin'], updates);

const topicUpdate = (local: string, remote: string): string =>
  `refs/heads/topic ${local} refs/heads/topic ${remote}\n`;

// Orca's checkpoint refs snapshot work in progress outside every branch, and are never pushed.
const commitOnCheckpoint = async (content: string): Promise<void> => {
  git('switch', '--quiet', '--detach');
  git('update-ref', 'refs/orca/checkpoints/probe', await commitFile('fixture.txt', content));
  git('switch', '--quiet', 'topic');
};

const pushTopic = (): string => {
  git('push', '--quiet', 'origin', 'topic');
  return git('rev-parse', 'HEAD');
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ripple-scan-secrets-'));
  gitIn(root, 'init', '--quiet', '--bare', 'origin.git');
  gitIn(root, 'init', '--quiet', '--initial-branch=main', 'work');
  repositoryReady = true;
  git('remote', 'add', 'origin', join(root, 'origin.git'));
  await commitFile('README.md', 'ripple\n');
  git('push', '--quiet', 'origin', 'main');
  git('switch', '--quiet', '--create', 'topic');
});

afterEach(async () => {
  repositoryReady = false;
  await rm(root, { recursive: true, force: true });
});

describe('The pre-push secret scan', () => {
  it('blocks a push that sends a commit holding a secret', async () => {
    const pushed = await commitFile('config.txt', `token = ${agentToken}\n`);

    const result = scanPush(topicUpdate(pushed, zero));

    expect(result.output).toMatch(leaked);
    expect(result.exitCode).toBe(1);
  });

  it('lets a push through when a secret sits only on a local ref it does not send', async () => {
    await commitOnCheckpoint(`${agentToken}\n`);
    const pushed = await commitFile('notes.txt', 'no secret here\n');

    const before = scan(['all']);
    const result = scanPush(topicUpdate(pushed, zero));

    expect(before.output).toMatch(leaked);
    expect(result.output).toContain('no leaks found');
    expect(result.exitCode).toBe(0);
  });

  it('blocks an update to a branch that sends a commit holding a secret', async () => {
    await commitFile('notes.txt', 'no secret here\n');
    const onRemote = pushTopic();
    const pushed = await commitFile('config.txt', `token = ${agentToken}\n`);

    const result = scanPush(topicUpdate(pushed, onRemote));

    expect(result.output).toMatch(leaked);
    expect(result.exitCode).toBe(1);
  });

  it('lets an update through when the secret is only in commits the remote already has', async () => {
    await commitFile('config.txt', `token = ${agentToken}\n`);
    const onRemote = pushTopic();
    const pushed = await commitFile('notes.txt', 'no secret here\n');

    const result = scanPush(topicUpdate(pushed, onRemote));

    expect(result.output).toContain('no leaks found');
    expect(result.exitCode).toBe(0);
  });

  it('scans an update over a remote commit never fetched past every commit the remote has', async () => {
    await commitFile('config.txt', `token = ${agentToken}\n`);
    pushTopic();
    const pushed = await commitFile('notes.txt', 'no secret here\n');

    const result = scanPush(topicUpdate(pushed, neverFetched));

    expect(result.output).toContain('no leaks found');
    expect(result.exitCode).toBe(0);
  });

  it('blocks a push when only one of the refs it sends holds a secret', async () => {
    const clean = await commitFile('notes.txt', 'no secret here\n');
    git('switch', '--quiet', '--create', 'other');
    const secret = await commitFile('config.txt', `token = ${agentToken}\n`);

    const result = scanPush(
      `${topicUpdate(clean, zero)}refs/heads/other ${secret} refs/heads/other ${zero}\n`,
    );

    expect(result.output).toMatch(leaked);
    expect(result.exitCode).toBe(1);
  });

  it('lets a push that sends nothing through', () => {
    const result = scanPush('');

    expect(result.exitCode).toBe(0);
  });

  it('refuses an unknown mode with its usage', () => {
    const result = scan(['everything']);

    expect(result.output).toContain('usage: bun scripts/scan-secrets.ts pushed <remote> | all');
    expect(result.exitCode).toBe(2);
  });

  it('still finds a secret on any local ref when the whole history is scanned', async () => {
    await commitOnCheckpoint(`${agentToken}\n`);

    const result = scan(['all']);

    expect(result.output).toMatch(leaked);
    expect(result.exitCode).toBe(1);
  });

  it('still finds a secret on a line that names an idempotency key', async () => {
    await commitFile('config.txt', `idempotency_key = ${agentToken}\n`);

    const result = scan(['all']);

    expect(result.output).toMatch(leaked);
    expect(result.exitCode).toBe(1);
  });

  it('lets an image name with a density suffix through', async () => {
    await commitFile('README.md', '![logo](logo-dark@2x.png) ![icon](icon@3x.webp)\n');

    const result = scan(['all']);

    expect(result.output).toContain('no leaks found');
    expect(result.exitCode).toBe(0);
  });

  it('lets a placeholder address through in any case', async () => {
    await commitFile('fixture.txt', 'from Ada@Example.com and ADA@EXAMPLE.INVALID\n');

    const result = scan(['all']);

    expect(result.output).toContain('no leaks found');
    expect(result.exitCode).toBe(0);
  });

  it('still finds a real email address', async () => {
    // Built at run time, so this file never holds an address itself.
    await commitFile('fixture.txt', `write to ${['ada', 'mailbox.org'].join('@')}\n`);

    const result = scan(['all']);

    expect(result.output).toMatch(leaked);
    expect(result.exitCode).toBe(1);
  });

  it('asks for gitleaks when it is not installed', () => {
    const result = scan(['all'], '', { ...isolated(), PATH: '/nonexistent' });

    expect(result.output).toContain('gitleaks is required to scan for secrets');
    expect(result.exitCode).toBe(1);
  });

  it('runs from the pre-push hook on the commits the push sends', async () => {
    const hook = await readFile(join(import.meta.dir, '..', '..', '.githooks', 'pre-push'), 'utf8');

    expect(hook).toContain('bun scripts/scan-secrets.ts pushed "$1"');
    expect(hook).not.toContain('--log-opts');
  });
});
