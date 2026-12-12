// What the pre-push hook needs to skip a validate that already passed (issue #182): the trees a
// green validate stamped, the trees a push sends, and the lines of the validate log worth printing.
const noCommit = /^0+$/;

export const pushedCommits = (updates: string): string[] =>
  updates
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[1])
    .filter((sha): sha is string => sha !== undefined && !noCommit.test(sha));

const linesOf = (stamp: string): string[] => stamp.split('\n').filter((line) => line !== '');

export const isValidated = (stamp: string, trees: string[]): boolean => {
  const stamped = new Set(linesOf(stamp));
  return trees.every((tree) => stamped.has(tree));
};

export const stampWith = (stamp: string, tree: string, keep: number): string =>
  `${[...linesOf(stamp).filter((line) => line !== tree), tree].slice(-keep).join('\n')}\n`;

export const failingTests = (log: string): string[] => [
  ...new Set(
    log
      .split('\n')
      .filter((line) => line.startsWith('(fail) '))
      .map((line) => line.slice('(fail) '.length).replace(/ \[[\d.]+m?s\]$/, '')),
  ),
];

export const passCounts = (log: string): string[] =>
  log.split('\n').filter((line) => /^ *\d+ (pass|fail)$/.test(line));
