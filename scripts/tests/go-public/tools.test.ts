import { describe, expect, it } from 'bun:test';
import { gitleaksFindingsTrusted, withoutGitVariables } from '../../go-public/tools';

describe('withoutGitVariables', () => {
  it('runs every command without the GIT_ variables its caller exports, keeping the rest', () => {
    const env = { PATH: '/bin', HOME: '/home/ada', GIT_DIR: '/decoy.git', GIT_WORK_TREE: '/decoy' };

    const cleaned = withoutGitVariables(env);

    expect(cleaned).toStrictEqual({ PATH: '/bin', HOME: '/home/ada' });
  });
});

describe('gitleaksFindingsTrusted', () => {
  it('trusts a scan that ended with or without leaks', () => {
    const verdicts = [
      gitleaksFindingsTrusted({ exitCode: 0, stderr: 'INF no leaks found' }),
      gitleaksFindingsTrusted({ exitCode: 1, stderr: 'WRN leaks found: 2' }),
    ];

    expect(verdicts).toEqual([true, true]);
  });

  it('distrusts a scan whose git log failed, though gitleaks exits 0', () => {
    const verdict = gitleaksFindingsTrusted({
      exitCode: 0,
      stderr: '\x1b[31mERR\x1b[0m [git] fatal: bad object',
    });

    expect(verdict).toBe(false);
  });

  it('distrusts a scan that skipped an archive nested deeper than it opens, though gitleaks exits 0', () => {
    const verdict = gitleaksFindingsTrusted({
      exitCode: 0,
      stderr:
        '\x1b[33mWRN\x1b[0m \x1b[1mskipping archive: exceeds max archive depth\x1b[0m max_archive_depth=3 path=a.zip!b.zip!c.zip!d.zip',
    });

    expect(verdict).toBe(false);
  });

  it('distrusts a scan gitleaks could not start', () => {
    const verdict = gitleaksFindingsTrusted({
      exitCode: 0,
      stderr: '\x1b[31mFTL\x1b[0m bad config',
    });

    expect(verdict).toBe(false);
  });

  it('distrusts any exit above 1', () => {
    const verdict = gitleaksFindingsTrusted({ exitCode: 2, stderr: '' });

    expect(verdict).toBe(false);
  });
});
