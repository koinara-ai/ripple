// Checks that every commit of a pull request from a fork is signed off by its author (scripts/dco.ts).
//   bun scripts/check-dco.ts --range <a>..<b>
import { type DcoCommit, dcoProblems } from './dco';
import { runOrThrow } from './processes';

const [flag, range] = Bun.argv.slice(2);
if (flag !== '--range' || !range) {
  console.error('usage: bun scripts/check-dco.ts --range <a>..<b>');
  process.exit(2);
}

const { stdout } = await runOrThrow([
  'git',
  'log',
  '--no-merges',
  '--format=%x1e%h%x00%an%x00%ae%x00%B',
  range,
]);
const commits: DcoCommit[] = stdout
  .split('\x1e')
  .filter((entry) => entry.trim() !== '')
  .map((entry) => {
    const [sha = '', authorName = '', authorEmail = '', message = ''] = entry.split('\0');
    return { sha, authorName, authorEmail, message };
  });

const problems = dcoProblems(commits);
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  console.error('\nSign off each commit with `git commit -s`. See CONTRIBUTING.md.');
  process.exit(1);
}
