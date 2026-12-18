// Checks commit messages against Conventional Commits (rules in ./commit-message.ts).
//   bun scripts/check-commits.ts --file <path> [--amend]
//                                                  the commit-msg hook: one message, fixup! allowed
//   bun scripts/check-commits.ts --range <a>..<b>  CI: every non-merge commit of a pull request
//   bun scripts/check-commits.ts --title <text> --diff <base>...<head>
//                                                  CI: the pull request title, against all its files
// --dependabot, last, lets a pull request that Dependabot opened keep the description it writes.
import { readFile } from 'node:fs/promises';
import { commitMessageProblems } from './commit-message';
import { runOrThrow } from './processes';

type Checked = { label: string; problems: string[] };

const git = async (args: string[]) => (await runOrThrow(['git', ...args])).stdout;

// Both sides of a move, because moving a file out of src/ changes the product, and each path
// as it is, ending in \0, because git quotes a path with non-ASCII bytes, " or \.
const changedPathsOptions = ['--name-only', '--no-renames', '-z'];

const pathsIn = (output: string): string[] => output.split('\0').filter((path) => path !== '');

// An amend replaces HEAD, so its files are measured from HEAD's parent, or from nothing for the first commit.
const amendedFrom = async (): Promise<string> => {
  const [parent = ''] = (await git(['log', '-1', '--format=%P', 'HEAD'])).trim().split(' ');
  return parent !== '' ? parent : (await git(['hash-object', '-t', 'tree', '/dev/null'])).trim();
};

const commitsIn = async (range: string, dependabot: boolean): Promise<Checked[]> => {
  // Each commit reads as \x1e, its sha, \0, its message, \0, then a newline and the paths it
  // changes, each ending in \0.
  const output = await git([
    'log',
    '--no-merges',
    ...changedPathsOptions,
    '--format=%x1e%h%x00%B%x00',
    range,
  ]);
  return output
    .split('\x1e')
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [sha = '', message = '', ...changes] = entry.split('\0');
      const header = message.split('\n')[0] ?? '';
      const files = changes.map((path) => path.replace(/^\n/, '')).filter((path) => path !== '');
      return {
        label: `${sha} ${header}`,
        problems: commitMessageProblems(message.trim(), { files, dependabot }),
      };
    });
};

const check = async (
  [mode, value, option, range]: string[],
  dependabot: boolean,
): Promise<Checked[]> => {
  if (mode === '--file' && value) {
    const message = await readFile(value, 'utf8');
    const base = option === '--amend' ? [await amendedFrom()] : [];
    const files = pathsIn(await git(['diff', '--cached', ...changedPathsOptions, ...base]));
    return [
      {
        label: 'this commit',
        problems: commitMessageProblems(message, { allowAutosquash: true, files }),
      },
    ];
  }
  if (mode === '--range' && value) {
    return commitsIn(value, dependabot);
  }
  if (mode === '--title' && value !== undefined && option === '--diff' && range) {
    const files = pathsIn(await git(['diff', ...changedPathsOptions, range]));
    return [
      {
        label: `title "${value}"`,
        problems: commitMessageProblems(value, { files, title: true, dependabot }),
      },
    ];
  }
  console.error(
    'usage: bun scripts/check-commits.ts --file <path> [--amend] | --range <a>..<b> | --title <text> --diff <base>...<head>',
  );
  process.exit(2);
};

const args = Bun.argv.slice(2);
const dependabot = args.at(-1) === '--dependabot';
const results = await check(dependabot ? args.slice(0, -1) : args, dependabot);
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
