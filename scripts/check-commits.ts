// Checks commit messages against Conventional Commits (rules in ./commit-message.ts).
//   bun scripts/check-commits.ts --file <path>     the commit-msg hook: one message, fixup! allowed
//   bun scripts/check-commits.ts --range <a>..<b>  CI: every non-merge commit of a pull request
//   bun scripts/check-commits.ts --title <text>    CI: the pull request title
import { readFile } from 'node:fs/promises';
import { commitMessageProblems } from './commit-message';

type Checked = { label: string; problems: string[] };

const commitsIn = async (range: string): Promise<Checked[]> => {
  const git = Bun.spawn(['git', 'log', '--no-merges', '--format=%h%x00%B%x1e', range], {
    stdout: 'pipe',
  });
  const output = await new Response(git.stdout).text();
  if ((await git.exited) !== 0) {
    throw new Error(`git log ${range} failed`);
  }
  return output
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [sha = '', message = ''] = entry.split('\0');
      const header = message.split('\n')[0] ?? '';
      return { label: `${sha} ${header}`, problems: commitMessageProblems(message.trim()) };
    });
};

const check = async (mode: string | undefined, value: string | undefined): Promise<Checked[]> => {
  if (mode === '--file' && value) {
    const message = await readFile(value, 'utf8');
    return [
      { label: 'this commit', problems: commitMessageProblems(message, { allowAutosquash: true }) },
    ];
  }
  if (mode === '--range' && value) {
    return commitsIn(value);
  }
  if (mode === '--title' && value !== undefined) {
    return [{ label: `title "${value}"`, problems: commitMessageProblems(value) }];
  }
  console.error(
    'usage: bun scripts/check-commits.ts --file <path> | --range <a>..<b> | --title <text>',
  );
  process.exit(2);
};

const results = await check(Bun.argv[2], Bun.argv[3]);
const failed = results.filter((result) => result.problems.length > 0);
for (const { label, problems } of failed) {
  console.error(`${label}\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
}
if (failed.length > 0) {
  console.error(
    '\nCommit messages follow Conventional Commits: <type>(<scope>): <description>. See CONTRIBUTING.md.',
  );
  process.exit(1);
}
