import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ShownText,
  type TextKind,
  textDocuments,
  titleDocuments,
} from '../go-public/shown-text';
import { withoutGitVariables } from '../go-public/tools';
import { scanHistory, scanTexts } from '../go-public-audit';

// Built at run time, so this file never holds a token itself.
const agentToken = ['rpl', 'A'.repeat(43)].join('_');
// One of the patterns the reviewed texts name to explain the transcript rule, built at run time
// for the same reason.
const ruleDescription = ['rate', 'limit', 'event'].join('_');

let root = '';

// Each text is written as the audit writes it, so renaming a kind cannot silently miss the allowlist.
const shown = async (
  kind: TextKind,
  id: string,
  body: string,
  edits: ShownText['edits'] = [],
): Promise<string[]> => {
  const documents = textDocuments({ kind, id, url: '', body, edits });
  await Promise.all(documents.map(({ file, text }) => writeFile(join(root, 'texts', file), text)));
  return documents.map(({ file }) => file);
};

const scan = () => scanTexts(join(root, 'texts'), join(root, 'report.json'));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ripple-go-public-'));
  await mkdir(join(root, 'texts'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('The go-public text scan', () => {
  it('reports a secret in a text, by its file', async () => {
    const [file = ''] = await shown('issue', '1', `token = ${agentToken}\n`);

    const found = await scan();

    expect(found).toEqual([{ file, rule: 'ripple-agent-token' }]);
  });

  it("lets the reviewed comment's description of the transcript rule through, in every revision", async () => {
    await shown('issuecomment', '7614562035', `The rule matches ${ruleDescription}.\n`, [
      { text: `It matches ${ruleDescription}.\n`, deletedAt: null },
    ]);

    const found = await scan();

    expect(found).toEqual([]);
  });

  it("lets PR #181's report of a blocked fixture through", async () => {
    await shown('pull', '181', `The hook blocked a fixture holding ${ruleDescription}.\n`);

    const found = await scan();

    expect(found).toEqual([]);
  });

  it('still reports the transcript rule in any other text', async () => {
    const [file = ''] = await shown('issuecomment', '1', `The rule matches ${ruleDescription}.\n`);

    const found = await scan();

    expect(found).toEqual([{ file, rule: 'harness-session-metadata' }]);
  });

  it('still reports a secret in an allowlisted text, since the allowlist covers one rule only', async () => {
    const [file = ''] = await shown('issuecomment', '7614562035', `token = ${agentToken}\n`);

    const found = await scan();

    expect(found).toEqual([{ file, rule: 'ripple-agent-token' }]);
  });

  it("still reports a secret in PR #181's body", async () => {
    const [file = ''] = await shown('pull', '181', `token = ${agentToken}\n`);

    const found = await scan();

    expect(found).toEqual([{ file, rule: 'ripple-agent-token' }]);
  });

  it("lets every revision of PR #181's body through", async () => {
    await shown('pull', '181', `Blocked: ${ruleDescription}.\n`, [
      { text: `Earlier: ${ruleDescription}.\n`, deletedAt: null },
    ]);

    const found = await scan();

    expect(found).toEqual([]);
  });

  it("still reports the transcript rule in PR #181's title", async () => {
    const [{ file = '', text = '' } = {}] = titleDocuments({
      kind: 'pull',
      id: '181',
      url: '',
      title: ruleDescription,
      earlier: [],
    });
    await writeFile(join(root, 'texts', file), text);

    const found = await scan();

    expect(found).toEqual([{ file, rule: 'harness-session-metadata' }]);
  });
});

describe('The go-public audit on an error', () => {
  const entry = join(import.meta.dir, '..', 'go-public-audit.ts');

  const audit = (env: Record<string, string>) => {
    const result = Bun.spawnSync([process.execPath, entry], { env });
    return { exitCode: result.exitCode, stderr: result.stderr.toString() };
  };

  it('exits 2 with its message, and no stack trace, when gh is missing', () => {
    const result = audit({ PATH: '/nonexistent', HOME: root });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/^go-public audit: .*gh/m);
    expect(result.stderr).not.toMatch(/^\s+at /m);
  });

  it('exits 2 with its message, though its caller exports decoy git variables', () => {
    const result = audit({
      PATH: '/nonexistent',
      HOME: root,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_DIR: join(root, 'decoy.git'),
      GIT_WORK_TREE: join(root, 'decoy'),
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/^go-public audit: /m);
    expect(result.stderr).not.toMatch(/^\s+at /m);
  });
});

describe('The go-public history scan', () => {
  // A scratch repository, cut off from the repository and the git hook that may be running these tests.
  const isolated = {
    ...withoutGitVariables(process.env),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Ada',
    GIT_AUTHOR_EMAIL: 'ada@example.com',
    GIT_COMMITTER_NAME: 'Ada',
    GIT_COMMITTER_EMAIL: 'ada@example.com',
  };

  const git = (...args: string[]): string => {
    const result = Bun.spawnSync(['git', '-C', join(root, 'repository'), ...args], {
      env: isolated,
    });
    if (result.exitCode !== 0) {
      throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`);
    }
    return result.stdout.toString().trim();
  };

  it('refuses a scan gitleaks could not read whole, rather than pass on nothing', async () => {
    await mkdir(join(root, 'repository'));
    git('init', '--quiet');
    await writeFile(join(root, 'repository', 'config.txt'), `token = ${agentToken}\n`);
    git('add', 'config.txt');
    git('commit', '--quiet', '--message', 'add config');
    const blob = git('rev-parse', 'HEAD:config.txt');
    await rm(join(root, 'repository', '.git', 'objects', blob.slice(0, 2), blob.slice(2)));

    const scan = scanHistory(join(root, 'repository'), join(root, 'report.json'));

    await expect(scan).rejects.toThrow('gitleaks failed');
  });
});
