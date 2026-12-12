// Checks every `Since <version>` mark a pull request adds to the site (rules in ./since-marks.ts).
//   bun scripts/check-since-marks.ts --title <text> --diff <base>...<head>
// Needs the repository's tags, and gh to find the open release pull request.
import { sinceMarkProblems } from './since-marks';

const run = async (command: string[]): Promise<string> => {
  const child = Bun.spawn(command, { stdout: 'pipe' });
  const output = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) {
    throw new Error(`${command.join(' ')} failed`);
  }
  return output;
};

const lines = (output: string): string[] => output.split('\n').filter((line) => line !== '');

const [titleFlag, title, diffFlag, range = ''] = Bun.argv.slice(2);
const [base] = range.split('...');
if (titleFlag !== '--title' || title === undefined || diffFlag !== '--diff' || !base) {
  console.error('usage: bun scripts/check-since-marks.ts --title <text> --diff <base>...<head>');
  process.exit(2);
}

const [tags, subjects, openRelease, diff] = await Promise.all([
  run(['git', 'tag', '--list', 'v*']).then(lines),
  // main's commits that no tag holds: those since the latest release.
  run(['git', 'log', '--format=%s', base, '--not', '--tags=v*']).then(lines),
  run([
    'gh',
    'pr',
    'list',
    // release-please's branch: a search for the title finds nothing, its punctuation breaks it.
    '--head',
    'release-please--branches--main--components--ripple',
    '--state',
    'open',
    '--json',
    'title,isCrossRepository',
    '--jq',
    // A fork may open a PR from a branch of the same name: only this repository's PR counts.
    '[.[] | select(.isCrossRepository | not) | .title][0] // ""',
  ]),
  run(['git', 'diff', '-U0', range, '--', 'website/src/content/docs']),
]);

const problems = sinceMarkProblems(diff, {
  tags,
  subjects,
  title,
  openRelease: openRelease.trim(),
});
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  console.error(
    '\nA Since mark names the version release-please cuts next, or a released one (docs-site premise 4).',
  );
  process.exit(1);
}
console.log('since marks: every added mark names a released version or the next one');
