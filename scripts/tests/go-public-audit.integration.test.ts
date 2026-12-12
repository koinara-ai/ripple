import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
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
import { namesPrivateRepositoryIn, scanArchives, scanHistory, scanTexts } from '../go-public-audit';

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

  it("lets an idempotency key through, as the repository's own allowlist does", async () => {
    // Built at run time: a high-entropy label generic-api-key would take for a key.
    const label = ['q8Zr2Lm5', 'Xk7Tv1Pw', '9Hn3Bc6Jd4'].join('');
    await shown('issue', '2', `"idempotency_key": "${label}"\n`);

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

describe('The go-public scan of workflow logs and artifacts', () => {
  // Built at run time, so this file never holds a home path itself.
  const homePath = ['', 'Users', 'someone', 'work'].join('/');

  // Built at run time too: a token as a mutant's test output shows it, and a translator's address.
  const operatorToken = ['rpo', 'B'.repeat(43)].join('_');
  const address = ['translator', 'mail.example.net'].join('@');

  // A zip of the files given, by their paths inside it, as GitHub serves an artifact.
  const archiveOf = async (name: string, files: Record<string, string>): Promise<void> => {
    const staging = join(root, 'staging', name);
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(staging, path, '..'), { recursive: true });
      await writeFile(join(staging, path), text);
    }
    const zipped = Bun.spawnSync(['zip', '-q', '-r', join(root, 'texts', name), '.'], {
      cwd: staging,
    });
    expect(zipped.exitCode).toBe(0);
  };

  const archive = (name: string, text: string) => archiveOf(name, { 'step.txt': text });

  // The github-pages artifact: the site as a tarball, inside the zip.
  const siteArtifact = async (files: Record<string, string>): Promise<void> => {
    const site = join(root, 'site');
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(site, path, '..'), { recursive: true });
      await writeFile(join(site, path), text);
    }
    const tarred = Bun.spawnSync(['tar', '-cf', join(root, 'artifact.tar'), '-C', site, '.']);
    expect(tarred.exitCode).toBe(0);
    const zipped = Bun.spawnSync([
      'zip',
      '-q',
      '-j',
      join(root, 'texts', 'artifact-9-github-pages.zip'),
      join(root, 'artifact.tar'),
    ]);
    expect(zipped.exitCode).toBe(0);
  };

  const scan = () => scanArchives(join(root, 'texts'), join(root, 'report.json'));

  it('reports a home path inside a downloaded zip, by the zip', async () => {
    await archive('run-42.zip', `cd ${homePath}\n`);

    const found = await scan();

    expect(found).toEqual([{ file: 'run-42.zip', rule: 'personal-home-path' }]);
  });

  it('reports a home path in a tarball inside an artifact zip, as github-pages serves it', async () => {
    await siteArtifact({ 'page.html': `<p>${homePath}</p>\n` });

    const found = await scan();

    expect(found).toEqual([{ file: 'artifact-9-github-pages.zip', rule: 'personal-home-path' }]);
  });

  it("lets a token in a mutation report's test output through", async () => {
    await archiveOf('artifact-10-mutation-report.zip', {
      'mutation.json': `{"statusReason":"Received: ${operatorToken}"}\n`,
      'mutation.html': `<script>"${operatorToken}"</script>\n`,
    });

    const found = await scan();

    expect(found).toEqual([]);
  });

  it('still reports a token in a file named like a mutation report in the logs of a run', async () => {
    await archiveOf('run-42-1.zip', { 'mutation.json': `${operatorToken}\n` });

    const found = await scan();

    expect(found).toEqual([{ file: 'run-42-1.zip', rule: 'ripple-operator-token' }]);
  });

  it('still reports a home path in a mutation report, since the allowlist covers tokens only', async () => {
    await archiveOf('artifact-10-mutation-report.zip', { 'mutation.json': `${homePath}\n` });

    const found = await scan();

    expect(found).toEqual([
      { file: 'artifact-10-mutation-report.zip', rule: 'personal-home-path' },
    ]);
  });

  it('still reports a token in a mutation report of another artifact', async () => {
    await archiveOf('artifact-11-other.zip', { 'mutation.json': `${operatorToken}\n` });

    const found = await scan();

    expect(found).toEqual([{ file: 'artifact-11-other.zip', rule: 'ripple-operator-token' }]);
  });

  it('still reports a token in a mutation report below the root of the artifact', async () => {
    await archiveOf('artifact-10-mutation-report.zip', {
      'nested/mutation.json': `${operatorToken}\n`,
    });

    const found = await scan();

    expect(found).toEqual([
      { file: 'artifact-10-mutation-report.zip', rule: 'ripple-operator-token' },
    ]);
  });

  it("lets the translators' addresses bundled in the site's search and UI scripts through", async () => {
    await siteArtifact({
      'pagefind/pagefind-ui.js': `credits("${address}")\n`,
      '_astro/ui-core.BP8bysHk.js': `credits("${address}")\n`,
    });

    const found = await scan();

    expect(found).toEqual([]);
  });

  it('still reports an address in a page of the site', async () => {
    await siteArtifact({ 'index.html': `<a>${address}</a>\n` });

    const found = await scan();

    expect(found).toEqual([{ file: 'artifact-9-github-pages.zip', rule: 'personal-email' }]);
  });

  it("still reports an address in another of the site's scripts", async () => {
    await siteArtifact({ '_astro/page.Ab12.js': `"${address}"\n` });

    const found = await scan();

    expect(found).toEqual([{ file: 'artifact-9-github-pages.zip', rule: 'personal-email' }]);
  });

  it("still reports a token in the site's search script, since the allowlist covers addresses only", async () => {
    await siteArtifact({ 'pagefind/pagefind-ui.js': `"${operatorToken}"\n` });

    const found = await scan();

    expect(found).toEqual([{ file: 'artifact-9-github-pages.zip', rule: 'ripple-operator-token' }]);
  });

  it('finds nothing in a zip of clean logs', async () => {
    await archive('artifact-9.zip', 'bun test\n');

    const found = await scan();

    expect(found).toEqual([]);
  });

  // A fictional private repository, held by its hash as the audit holds the real one.
  const privateHash = createHash('sha256').update('acme-vault').digest('hex');
  const namesPrivate = (file: string) =>
    namesPrivateRepositoryIn(join(root, 'texts', file), privateHash);

  it('finds a private repository named in the logs of a run', async () => {
    await archive('run-42.zip', 'Cloning https://github.com/acme/acme-vault\n');

    expect(await namesPrivate('run-42.zip')).toBe(true);
  });

  it('finds a private repository named in a page of the site artifact', async () => {
    await siteArtifact({ 'page.html': '<a href="acme/acme-vault#3">plans</a>\n' });

    expect(await namesPrivate('artifact-9-github-pages.zip')).toBe(true);
  });

  it('stops on a download unzip cannot read, rather than pass it', async () => {
    await writeFile(join(root, 'texts', 'run-43.zip'), 'not a zip');

    await expect(namesPrivate('run-43.zip')).rejects.toThrow('unzip of run-43.zip failed');
  });

  it('finds no private repository in logs that name only public ones', async () => {
    await archive('run-42.zip', 'uses actions/checkout and oven-sh/setup-bun\n');

    expect(await namesPrivate('run-42.zip')).toBe(false);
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
