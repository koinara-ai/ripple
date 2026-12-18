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

const headerProblems = (headerLine: string, dependabot = false): string[] => {
  const header = headerShape.exec(headerLine);
  if (!header) {
    return ['the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"'];
  }
  const [, type = '', , description = ''] = header;
  if (!types.includes(type)) {
    const list = `${types.slice(0, -1).join(', ')} or ${types.at(-1)}`;
    return [`"${type}" is not a type: use ${list}`];
  }
  return dependabot ? [] : descriptionProblems(description);
};

const isTestFile = (file: string): boolean => file.includes('/tests/') || file.endsWith('.test.ts');

const isProductFile = (file: string): boolean => {
  // Outside src/ and skills/, these decide the binary: the dependencies it bundles, the Bun runtime
  // it is compiled with (release.yml), the release build flags and how its imports resolve.
  const buildInputs = [
    'package.json',
    'bun.lock',
    '.bun-version',
    'scripts/build-release.ts',
    'tsconfig.json',
  ];
  return (
    (file.startsWith('src/') && !isTestFile(file)) ||
    file.startsWith('skills/') ||
    buildInputs.includes(file)
  );
};

// release-please never releases on a change that stays in the docs site (exclude-paths).
const staysInTheSite = (files: readonly string[]): boolean =>
  files.length > 0 && files.every((file) => file.startsWith('website/'));

// These types, and a breaking change of any type, raise the version, so release-please releases a
// new binary on them (ADR 0020).
const releasesTheBinary = (lines: string[]): boolean => {
  const releasingTypes = ['feat', 'fix', 'perf'];
  const breakingHeader = /^\w+(\([a-z0-9-]+\))?!: /;
  const breakingFooter = /^BREAKING[ -]CHANGE: /;
  const headerLine = lines[0] ?? '';
  const type = headerShape.exec(headerLine)?.[1] ?? '';
  return (
    releasingTypes.includes(type) ||
    breakingHeader.test(headerLine) ||
    lines.some((line) => breakingFooter.test(line))
  );
};

const productProblems = (lines: string[], files: readonly string[] | undefined): string[] => {
  if (!files || !releasesTheBinary(lines)) {
    return [];
  }
  if (files.some(isProductFile) || staysInTheSite(files)) {
    return [];
  }
  return [
    'feat, fix, perf and breaking changes must change the product (src/ outside tests, skills/, package.json, bun.lock, .bun-version, tsconfig.json or scripts/build-release.ts): use refactor, test, docs, chore, build or ci, without a breaking mark',
  ];
};

// A pull request title becomes the squashed header on main, which release-please must parse.
type Options = {
  allowAutosquash?: boolean;
  // Dependabot writes its own description ("Bump x from 1 to 2"): only its type and shape are checked.
  dependabot?: boolean;
  files?: readonly string[] | undefined;
  title?: boolean;
};

export const commitMessageProblems = (message: string, options: Options = {}): string[] => {
  const autosquash = autosquashPrefix.exec(message);
  if (autosquash) {
    // The commit it folds into carries the files of the change: they are not checked here.
    return options.allowAutosquash
      ? commitMessageProblems(message.slice(autosquash[0].length), { allowAutosquash: true })
      : [`fold "${autosquash[1]}!" commits with git rebase --autosquash before the pull request`];
  }
  const lines = message.split('\n').filter((line) => !line.startsWith('#'));
  const headerLine = lines[0] ?? '';
  if (!options.title && gitWrittenHeader.test(headerLine)) {
    return [];
  }
  return [
    ...headerProblems(headerLine, options.dependabot),
    ...bodyProblems(lines),
    ...productProblems(lines, options.files),
  ];
};
