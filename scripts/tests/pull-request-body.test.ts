import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pullRequestBodyProblems } from '../pull-request-body';

// A fictional private repository, so this public test names no real one.
const privateRepository = 'acme-vault';
const privateRepositoryHash = createHash('sha256').update(privateRepository).digest('hex');
const problemsOf = (body: string): string[] => pullRequestBodyProblems(body, privateRepositoryHash);

describe('pullRequestBodyProblems', () => {
  it('accepts a body without private names or home paths', () => {
    expect(problemsOf('## Summary\n\nFixes the title check of ripple#12.')).toEqual([]);
  });
  it('refuses a body that names the private repository', () => {
    expect(problemsOf('Tracked in acme-vault#4.')).toEqual(['the body names a private repository']);
  });
  it('refuses the private repository in a link, whatever its case', () => {
    expect(problemsOf('See https://github.com/owner/Acme-Vault/issues/4.')).toEqual([
      'the body names a private repository',
    ]);
  });
  it("refuses the private repository's clone address, which ends in .git", () => {
    expect(problemsOf('git clone https://github.com/owner/acme-vault.git')).toEqual([
      'the body names a private repository',
    ]);
  });
  // Built from its root, so this file holds no home path for the pre-commit scan to refuse.
  it.each(['/Users/', '/home/', 'C:\\Users\\'])(
    'refuses a body that holds a home path under %s',
    (root) => {
      expect(problemsOf(`Ran it from ${root}someone.`)).toEqual([
        'the body holds a home path (the personal-home-path rule of .gitleaks.toml)',
      ]);
    },
  );
  it('accepts the home path of the fictional user ada', () => {
    expect(problemsOf('Ran it from /Users/ada/ripple.')).toEqual([]);
  });
});

describe('bun scripts/pull-request-body.ts --body', () => {
  const script = join(import.meta.dir, '..', 'pull-request-body.ts');
  const check = (body: string): { exitCode: number; stderr: string } => {
    const result = Bun.spawnSync([process.execPath, script, '--body', body]);
    return { exitCode: result.exitCode, stderr: result.stderr.toString() };
  };

  it('fails on a refused body, without printing what it found', () => {
    const { exitCode, stderr } = check(`Ran it from ${'/home/'}someone.`);

    expect({ exitCode, printsPath: stderr.includes('someone') }).toEqual({
      exitCode: 1,
      printsPath: false,
    });
    expect(stderr).toContain('the body holds a home path');
  });
  it('passes a clean body', () => {
    expect(check('## Summary\n\nNothing private.').exitCode).toBe(0);
  });
});
