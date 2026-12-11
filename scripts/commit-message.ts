const types = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];
const maxDescriptionLength = 50;
// Headers git writes itself, on a merge or a revert.
const gitWrittenHeader = /^(Merge |Revert ")/;
// Prefixes `git commit --fixup`, `--squash` and `--fixup=amend:` write; `rebase --autosquash` folds them.
const autosquashPrefix = /^(fixup|squash|amend)! /;
const headerShape = /^(\w+)(\([a-z0-9-]+\))?!?: (.+)$/;

const descriptionProblems = (description: string): string[] => {
  const problems: string[] = [];
  if (description.length > maxDescriptionLength) {
    problems.push(
      `the description has ${description.length} characters: keep it to ${maxDescriptionLength}`,
    );
  }
  if (/^[A-Z]/.test(description)) {
    problems.push(
      'start the description in lowercase, as an imperative verb: "add", "fix", "remove"',
    );
  }
  if (description.endsWith('.')) {
    problems.push('end the description without a period');
  }
  return problems;
};

const bodyProblems = (lines: string[]): string[] =>
  lines.length > 1 && lines[1] !== '' ? ['leave a blank line between the header and the body'] : [];

const headerProblems = (headerLine: string): string[] => {
  const header = headerShape.exec(headerLine);
  if (!header) {
    return ['the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"'];
  }
  const [, type = '', , description = ''] = header;
  if (!types.includes(type)) {
    const list = `${types.slice(0, -1).join(', ')} or ${types.at(-1)}`;
    return [`"${type}" is not a type: use ${list}`];
  }
  return descriptionProblems(description);
};

type Options = { allowAutosquash?: boolean };

export const commitMessageProblems = (message: string, options: Options = {}): string[] => {
  const autosquash = autosquashPrefix.exec(message);
  if (autosquash) {
    return options.allowAutosquash
      ? commitMessageProblems(message.slice(autosquash[0].length), options)
      : [`fold "${autosquash[1]}!" commits with git rebase --autosquash before the pull request`];
  }
  const lines = message.split('\n').filter((line) => !line.startsWith('#'));
  const headerLine = lines[0] ?? '';
  if (gitWrittenHeader.test(headerLine)) {
    return [];
  }
  return [...headerProblems(headerLine), ...bodyProblems(lines)];
};
