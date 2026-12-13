// The merge gate for any pull request, release PRs included: waits until the checks main's ruleset
// requires have finished on the pull request's head commit, then exits 0 when they all passed and
// 1 when one failed, `gh` kept failing, or the pull request conflicts with main (rules in ./required-checks.ts). Read-only; needs `gh` logged in.
//   bun run pr:checks <number> && gh pr merge <number> --squash
// `gh pr checks` lists no check on a release PR, whose checks are dispatched runs (#319, ADR 0034).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runOrThrow } from './processes';
import { type CheckRun, requiredChecks, requiredChecksVerdict, retrying } from './required-checks';

// A transient error is retried with a growing pause; one that persists ends the gate with exit 1 (#480).
const gh = (args: string[]) =>
  retrying(async () => (await runOrThrow(['gh', ...args])).stdout, [1000, 2000, 4000], Bun.sleep);

const pr = Bun.argv[2] ?? '';
if (!/^\d+$/.test(pr)) {
  console.error('usage: bun run pr:checks <pull request number>');
  process.exit(2);
}

const ruleset = JSON.parse(
  await readFile(join(import.meta.dir, '..', '.github', 'rulesets', 'main.json'), 'utf8'),
);
const required = requiredChecks(ruleset);
const view = async (): Promise<{ head: string; mergeable: string }> => {
  const { headRefOid, mergeable } = JSON.parse(
    await gh(['pr', 'view', pr, '--json', 'headRefOid,mergeable']),
  );
  return { head: headRefOid, mergeable };
};
try {
  let shown = '';
  for (;;) {
    // The head is read on every poll: a push during the wait replaces it (#430, #438).
    const { head } = await view();
    // --slurp gathers every page into one array of pages.
    const pages: { check_runs: CheckRun[] }[] = JSON.parse(
      await gh([
        'api',
        '--paginate',
        '--slurp',
        `repos/{owner}/{repo}/commits/${head}/check-runs?per_page=100`,
      ]),
    );
    // Read after the runs: a head that differs now means the runs fetched are of a replaced head.
    const after = await view();
    const verdict = requiredChecksVerdict(
      required,
      pages.flatMap((page) => page.check_runs),
      after.mergeable,
      after.head !== head,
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
} catch (error) {
  console.error(`pull request #${pr}: the gate could not finish: ${(error as Error).message}`);
  process.exit(1);
}
