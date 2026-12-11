// Scans git history for secrets with gitleaks and the repository's rules (issue #62).
//   bun scripts/scan-secrets.ts pushed <remote>   the pre-push hook: only the commits the push sends,
//                                                 from the ref updates git writes on stdin (issue #135)
//   bun scripts/scan-secrets.ts all               on demand: every commit of every local ref
import { join } from 'node:path';
import { pushedRanges } from './pushed-ranges';

type ScanMode = 'pushed' | 'all';

const isScanMode = (mode: string | undefined): mode is ScanMode =>
  mode === 'pushed' || mode === 'all';

const gitleaks = (logOptions: string): number => {
  const config = join(import.meta.dir, '..', '.gitleaks.toml');
  return Bun.spawnSync(
    [
      'gitleaks',
      'git',
      '--config',
      config,
      '--redact',
      '--no-banner',
      `--log-opts=${logOptions}`,
      '.',
    ],
    { stdout: 'inherit', stderr: 'inherit' },
  ).exitCode;
};

const knownCommit = (sha: string): boolean =>
  Bun.spawnSync(['git', 'cat-file', '-e', `${sha}^{commit}`], { stderr: 'ignore' }).exitCode === 0;

const scanPushed = async (remote: string): Promise<number> => {
  const ranges = pushedRanges(await Bun.stdin.text(), remote, knownCommit);
  return ranges.map(gitleaks).some((exitCode) => exitCode !== 0) ? 1 : 0;
};

const [, , mode, remote = 'origin'] = process.argv;
if (!isScanMode(mode)) {
  console.error('usage: bun scripts/scan-secrets.ts pushed <remote> | all');
  process.exit(2);
}
if (Bun.which('gitleaks') === null) {
  console.error(
    'gitleaks is required to scan for secrets. Install it (brew install gitleaks, or https://github.com/gitleaks/gitleaks/releases) and try again.',
  );
  process.exit(1);
}
process.exit(mode === 'all' ? gitleaks('--all') : await scanPushed(remote));
