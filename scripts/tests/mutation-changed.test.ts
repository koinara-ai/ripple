import { describe, expect, it } from 'bun:test';
import { changedPaths, filesToMutate, gitCommands, strykerCommand } from '../mutation-changed';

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
  ])('are the whole of src/ when the mutation setup in %s changed', (setup) => {
    expect(
      filesToMutate(['src/messaging/domain/entities/Message.ts', setup], everyFileExists),
    ).toBe('all');
  });
});

describe('The Stryker command of a changed-files run', () => {
  it('is none when there is nothing to mutate', () => {
    expect(strykerCommand([])).toBe('nothing');
  });

  it("runs bun run mutation on the config's files for the whole of src/", () => {
    expect(strykerCommand('all')).toEqual(['bun', 'run', 'mutation']);
  });

  it('names one changed file in --mutate', () => {
    expect(strykerCommand(['src/shared/domain/Maybe.ts'])).toEqual([
      'bun',
      'run',
      'mutation',
      '--mutate',
      'src/shared/domain/Maybe.ts',
    ]);
  });

  it('names the changed files in one comma-separated --mutate', () => {
    const files = ['src/shared/domain/Maybe.ts', 'src/messaging/domain/entities/Message.ts'];

    expect(strykerCommand(files)).toEqual([
      'bun',
      'run',
      'mutation',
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
