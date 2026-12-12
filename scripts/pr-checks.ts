// The merge gate for any pull request, release PRs included: waits until the checks main's ruleset
// requires have finished on the pull request's head commit, then exits 0 when they all passed and
// 1 when one failed or the pull request conflicts with main (rules in ./required-checks.ts). Read-only; needs `gh` logged in.
//   bun run pr:checks <number> && gh pr merge <number> --squash
// `gh pr checks` lists no check on a release PR, whose checks are dispatched runs (#319, ADR 0034).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type CheckRun, requiredChecks, requiredChecksVerdict } from './required-checks';

const gh = async (args: string[]): Promise<string> => {
  const child = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`gh ${args.join(' ')}: ${stderr.trim()}`);
  }
  return stdout;
};

const pr = Bun.argv[2] ?? '';
if (!/^\d+$/.test(pr)) {
  console.error('usage: bun run pr:checks <pull request number>');
  process.exit(2);
}

const ruleset = JSON.parse(
  await readFile(join(import.meta.dir, '..', '.github', 'rulesets', 'main.json'), 'utf8'),
);
const required = requiredChecks(ruleset);
const head = (await gh(['pr', 'view', pr, '--json', 'headRefOid', '--jq', '.headRefOid'])).trim();
let shown = '';
for (;;) {
  // --slurp gathers every page into one array of pages.
  const pages: { check_runs: CheckRun[] }[] = JSON.parse(
    await gh([
      'api',
      '--paginate',
      '--slurp',
      `repos/{owner}/{repo}/commits/${head}/check-runs?per_page=100`,
    ]),
  );
  const mergeable = (
    await gh(['pr', 'view', pr, '--json', 'mergeable', '--jq', '.mergeable'])
  ).trim();
  const verdict = requiredChecksVerdict(
    required,
    pages.flatMap((page) => page.check_runs),
    mergeable,
  );
  const line =
    verdict.state === 'passed'
      ? `pull request #${pr}: every required check passed on ${head}`
      : verdict.state === 'conflicting'
        ? `pull request #${pr}: conflicts with main: rebase it on origin/main, then run the gate again`
        : `pull request #${pr}: ${verdict.state}: ${verdict.checks.join(', ')}`;
  if (line !== shown) {
    console.log(line);
    shown = line;
  }
  if (verdict.state !== 'pending') {
    process.exit(verdict.state === 'passed' ? 0 : 1);
  }
  await Bun.sleep(10_000);
}
