// The pre-push hook's validate bookkeeping (issue #182), run from the repository's folder:
//   bun scripts/pre-push-validate.ts check      stdin: the ref updates of a push; exit 0 when the
//                                               tree of every commit it sends already passed validate
//   bun scripts/pre-push-validate.ts record     a green validate stamps HEAD's tree, when the checkout is clean
//   bun scripts/pre-push-validate.ts report <log>   the failing test names and the pass counts of a validate log
import { join } from 'node:path';
import { failingTests, isValidated, passCounts, pushedCommits, stampWith } from './validated-trees';

const stampsKept = 20;

const git = (...args: string[]): string | undefined => {
  const result = Bun.spawnSync(['git', ...args], { stderr: 'ignore' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : undefined;
};

const stampFile = Bun.file(
  join(git('rev-parse', '--absolute-git-dir') ?? '.', 'ripple-validated-trees'),
);
const stamp = async (): Promise<string> => ((await stampFile.exists()) ? stampFile.text() : '');

const [, , command, log = ''] = process.argv;
if (command === 'check') {
  const trees = pushedCommits(await Bun.stdin.text()).map((sha) =>
    git('rev-parse', `${sha}^{tree}`),
  );
  const known = trees.filter((tree): tree is string => tree !== undefined);
  process.exit(known.length === trees.length && isValidated(await stamp(), known) ? 0 : 1);
} else if (command === 'record') {
  const tree = git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD^{tree}') : undefined;
  if (tree !== undefined) {
    await Bun.write(stampFile, stampWith(await stamp(), tree, stampsKept));
  }
} else if (command === 'report') {
  const text = await Bun.file(log).text();
  const failing = failingTests(text);
  if (failing.length > 0) {
    console.error(`Failing tests:\n${failing.map((name) => `  ${name}`).join('\n')}`);
  }
  console.log(passCounts(text).join('\n'));
} else {
  console.error('usage: bun scripts/pre-push-validate.ts check | record | report <log>');
  process.exit(2);
}
