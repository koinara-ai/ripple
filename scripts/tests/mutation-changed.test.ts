import { describe, expect, it } from 'bun:test';
import {
  changedLines,
  changedPaths,
  filesToMutate,
  gitCommands,
  strykerCommand,
  survivorsOnChangedLines,
} from '../mutation-changed';

const everyFileExists = (): boolean => true;

describe('The files a changed-files mutation run mutates', () => {
  it('are none when no file changed', () => {
    expect(filesToMutate([], everyFileExists)).toEqual([]);
  });

  it('are a changed source file under src/', () => {
    const source = 'src/messaging/domain/value-objects/Body.ts';

    expect(filesToMutate([source], everyFileExists)).toEqual([source]);
  });
  it('are every changed source file under src/', () => {
    const sources = ['src/shared/domain/Maybe.ts', 'src/messaging/domain/entities/Message.ts'];

    expect(filesToMutate(sources, everyFileExists)).toEqual(sources);
  });

  it('leave out a test file and a file under a tests folder', () => {
    const source = 'src/shared/domain/Maybe.ts';
    const changed = [
      source,
      'src/shared/domain/Maybe.test.ts',
      'src/shared/tests/e2e/daemonProcess.ts',
    ];

    expect(filesToMutate(changed, everyFileExists)).toEqual([source]);
  });
  it('leave out a file outside src/', () => {
    const source = 'src/messaging/domain/entities/Message.ts';

    expect(
      filesToMutate(['scripts/processes.ts', 'website/astro.config.ts', source], everyFileExists),
    ).toEqual([source]);
  });
  it('leave out a file under src/ that is not TypeScript', () => {
    const source = 'src/messaging/domain/entities/Message.ts';

    expect(filesToMutate(['src/shared/notes.md', source], everyFileExists)).toEqual([source]);
  });
  it('leave out a deleted file', () => {
    const source = 'src/messaging/domain/entities/Message.ts';
    const deleted = 'src/shared/domain/Gone.ts';

    expect(filesToMutate([deleted, source], (path) => path !== deleted)).toEqual([source]);
  });
  it('leave out a file outside src/ named like a setup file', () => {
    const source = 'src/messaging/domain/entities/Message.ts';

    expect(filesToMutate(['website/package.json', source], everyFileExists)).toEqual([source]);
  });

  it('leave out a file the Stryker config leaves out of mutate', () => {
    const source = 'src/messaging/domain/entities/Message.ts';

    expect(
      filesToMutate(['src/shared/infrastructure/cli/runCli.ts', source], everyFileExists),
    ).toEqual([source]);
  });

  it.each([
    'stryker.config.json',
    'scripts/mutation-changed.ts',
    '.github/workflows/mutation.yml',
    'package.json',
    'bun.lock',
    'bunfig.toml',
    '.bun-version',
    'tsconfig.json',
  ])('are a dry run when only the mutation setup in %s changed', (setup) => {
    expect(filesToMutate(['docs/README.md', setup], everyFileExists)).toBe('dry-run');
  });

  it('are the changed source files when the mutation setup changed beside them', () => {
    const source = 'src/messaging/domain/entities/Message.ts';

    expect(filesToMutate([source, 'package.json'], everyFileExists)).toEqual([source]);
  });
});

describe('The Stryker command of a changed-files run', () => {
  it('runs only the dry run, with no mutant, for a setup change', () => {
    expect(strykerCommand('dry-run', 'no-break.json')).toEqual([
      'bun',
      'run',
      'mutation',
      '--dryRunOnly',
    ]);
  });

  it('names one changed file in --mutate, under the config without a break threshold', () => {
    expect(strykerCommand(['src/shared/domain/Maybe.ts'], 'no-break.json')).toEqual([
      'bun',
      'run',
      'mutation',
      'no-break.json',
      '--mutate',
      'src/shared/domain/Maybe.ts',
    ]);
  });

  it('names the changed files in one comma-separated --mutate', () => {
    const files = ['src/shared/domain/Maybe.ts', 'src/messaging/domain/entities/Message.ts'];

    expect(strykerCommand(files, 'no-break.json')).toEqual([
      'bun',
      'run',
      'mutation',
      'no-break.json',
      '--mutate',
      'src/shared/domain/Maybe.ts,src/messaging/domain/entities/Message.ts',
    ]);
  });
});

describe('The changed paths git lists', () => {
  it('are the paths of a NUL-separated listing, ending in NUL', () => {
    const diff = 'src/shared/domain/Maybe.ts\0src/main.ts\0';

    expect(changedPaths(diff, '')).toEqual(['src/shared/domain/Maybe.ts', 'src/main.ts']);
  });

  it('count an untracked file as changed', () => {
    const untracked = 'src/shared/domain/Result.ts\0';

    expect(changedPaths('', untracked)).toEqual(['src/shared/domain/Result.ts']);
  });

  it('count the untracked files beside the changed ones', () => {
    expect(changedPaths('src/shared/domain/Maybe.ts\0', 'src/shared/domain/Result.ts\0')).toEqual([
      'src/shared/domain/Maybe.ts',
      'src/shared/domain/Result.ts',
    ]);
  });

  it('keep a path with a space whole', () => {
    const diff = 'src/shared/domain/Two Words.ts\0';

    expect(changedPaths(diff, '')).toEqual(['src/shared/domain/Two Words.ts']);
  });
});

describe('The git commands of a changed-files run', () => {
  it('find where the branch left its base', () => {
    expect(gitCommands.forkPoint('origin/main')).toEqual([
      'git',
      'merge-base',
      'origin/main',
      'HEAD',
    ]);
  });

  it('list every path changed since that point, whole, with a move as a deletion and an addition', () => {
    expect(gitCommands.changed('abc123')).toEqual([
      'git',
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      'abc123',
    ]);
  });

  it("list one file's changed lines since that point, with no context lines", () => {
    expect(gitCommands.fileDiff('abc123', 'src/shared/domain/Maybe.ts')).toEqual([
      'git',
      'diff',
      '-U0',
      '--no-renames',
      'abc123',
      '--',
      'src/shared/domain/Maybe.ts',
    ]);
  });

  it('list the untracked files git does not ignore, whole', () => {
    expect(gitCommands.untracked).toEqual([
      'git',
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ]);
  });
});

describe('The lines a file diff adds or changes', () => {
  it('are the one line of a hunk with no count', () => {
    expect(changedLines('@@ -3 +3 @@ const a = 1;\n-old\n+new\n')).toEqual(new Set([3]));
  });

  it('are every line of a hunk with a count', () => {
    expect(changedLines('@@ -9,0 +10,3 @@\n+a\n+b\n+c\n')).toEqual(new Set([10, 11, 12]));
  });

  it('are none for a hunk that only deletes', () => {
    expect(changedLines('@@ -5,2 +4,0 @@\n-a\n-b\n')).toEqual(new Set());
  });

  it('are the lines of every hunk', () => {
    expect(changedLines('@@ -1 +1 @@\n-a\n+b\n@@ -20,0 +21,2 @@\n+c\n+d\n')).toEqual(
      new Set([1, 21, 22]),
    );
  });

  it('are the whole file when the diff has no hunk, as for an untracked file', () => {
    expect(changedLines('')).toBe('all');
  });
});

describe('The survivors on the changed lines', () => {
  const file = 'src/shared/domain/Maybe.ts';
  const mutant = (status: string, line: number, endLine = line) => ({
    status,
    mutatorName: 'ConditionalExpression',
    location: { start: { line }, end: { line: endLine } },
  });
  const report = (...mutants: ReturnType<typeof mutant>[]) => ({ files: { [file]: { mutants } } });

  it('name a survivor on a changed line', () => {
    expect(
      survivorsOnChangedLines(report(mutant('Survived', 7)), { [file]: new Set([7]) }),
    ).toEqual([`${file}:7 Survived ConditionalExpression`]);
  });

  it('name a mutant no test reaches on a changed line', () => {
    expect(
      survivorsOnChangedLines(report(mutant('NoCoverage', 7)), { [file]: new Set([7]) }),
    ).toEqual([`${file}:7 NoCoverage ConditionalExpression`]);
  });

  it('name a survivor whose mutant spans a changed line, as an emptied block does', () => {
    expect(
      survivorsOnChangedLines(report(mutant('Survived', 5, 9)), { [file]: new Set([7]) }),
    ).toEqual([`${file}:5 Survived ConditionalExpression`]);
  });

  it('leave out a killed mutant on a changed line', () => {
    expect(survivorsOnChangedLines(report(mutant('Killed', 7)), { [file]: new Set([7]) })).toEqual(
      [],
    );
  });

  it('leave out a survivor on a line the change did not touch', () => {
    expect(
      survivorsOnChangedLines(report(mutant('Survived', 8)), { [file]: new Set([7]) }),
    ).toEqual([]);
  });

  it('name every survivor of a file changed whole', () => {
    expect(
      survivorsOnChangedLines(report(mutant('Survived', 3), mutant('Survived', 40)), {
        [file]: 'all',
      }),
    ).toEqual([
      `${file}:3 Survived ConditionalExpression`,
      `${file}:40 Survived ConditionalExpression`,
    ]);
  });

  it('leave out a file the change did not touch', () => {
    expect(survivorsOnChangedLines(report(mutant('Survived', 7)), {})).toEqual([]);
  });
});
