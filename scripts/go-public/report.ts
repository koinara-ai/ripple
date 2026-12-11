// The go-public checklist (issue #72): its items, how they are judged and printed, and the exit code.

export type Status = 'PASS' | 'FAIL' | 'PENDING';

export type Item = { title: string; status: Status; details: string[] };

export const judged = (title: string, problems: string[], notes: string[] = []): Item => ({
  title,
  status: problems.length === 0 ? 'PASS' : 'FAIL',
  details: [...problems, ...notes],
});

// Pending is what a private repository cannot prove yet, so only a failure stops the switch.
export const exitCode = (items: Item[]): number =>
  items.some(({ status }) => status === 'FAIL') ? 1 : 0;

const renderItem = ({ title, status, details }: Item, number: number): string[] => [
  `  ${number}. ${status.padEnd(8)} ${title}`,
  ...details.map((detail) => `       - ${detail}`),
];

export const renderReport = (before: Item[], after: Item[]): string =>
  [
    'Before the switch',
    ...before.flatMap((item, index) => renderItem(item, index + 1)),
    'After the switch',
    ...after.flatMap((item, index) => renderItem(item, before.length + index + 1)),
  ].join('\n');

// A list GitHub pages (a timeline, an edit history) read only in its first page: the item fails
// rather than pass on what it did not read.
export const unreadLists = (lists: { name: string; hasNextPage: boolean }[]): string[] =>
  lists
    .filter(({ hasNextPage }) => hasNextPage)
    .map(({ name }) => `${name} has more entries than the audit read`);
