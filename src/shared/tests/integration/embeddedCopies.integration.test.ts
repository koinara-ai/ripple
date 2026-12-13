import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { installCopies, writeEmbeddedFile } from '@/shared/infrastructure/embeddedCopies';

const expectedRefusal = (): never => {
  throw new Error('The install succeeded where it should have been refused.');
};

describe('The embedded copies an install command writes', () => {
  let home: string;
  const copy = {
    what: 'the test copy',
    version: '1.2.3',
    pathOf: (folder: string) => join(folder, 'copy', 'file.txt'),
    install: (folder: string) => writeEmbeddedFile(join(folder, 'copy', 'file.txt'), 'embedded'),
  };

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ripple-embedded-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('writes each folder in order, one line per file', async () => {
    const folders = [join(home, 'a'), join(home, 'b')];

    const output = await installCopies(folders, copy);

    const paths = folders.map(copy.pathOf);
    expect(output).toEqual({
      stdout: paths.map((path) => `Installed the test copy 1.2.3 at ${path}\n`).join(''),
      stderr: '',
    });
    expect(await Promise.all(paths.map((path) => readFile(path, 'utf8')))).toEqual([
      'embedded',
      'embedded',
    ]);
  });

  it('names the file and the reason of a failure, with nothing written before it', async () => {
    const blocked = join(home, 'blocked');
    await writeFile(blocked, 'a file, not a folder');

    const failure = await installCopies([blocked], copy).then(
      expectedRefusal,
      (error: CommandFailure) => error,
    );

    expect(failure).toBeInstanceOf(CommandFailure);
    expect(failure.exitCode).toBe(1);
    expect(failure.message).toMatch(
      new RegExp(`^Cannot install the test copy at ${copy.pathOf(blocked)}: .+\\.$`),
    );
    expect(failure.message).not.toContain('Already installed');
  });

  it('names the files already written when a later folder fails, and writes none after it', async () => {
    const written = [join(home, 'first'), join(home, 'second')];
    const blocked = join(home, 'blocked');
    await writeFile(blocked, 'a file, not a folder');

    const failure = await installCopies([...written, blocked, join(home, 'after')], copy).then(
      expectedRefusal,
      (error: CommandFailure) => error,
    );

    expect(failure.message).toEndWith(
      `. Already installed at ${written.map(copy.pathOf).join(', ')}.`,
    );
    expect(await stat(join(home, 'after')).catch(() => 'absent')).toBe('absent');
  });

  it('writes the file 0644 in a folder made 0755, whatever a group-writable umask says', async () => {
    const before = process.umask(0o002);
    try {
      await writeEmbeddedFile(join(home, 'made', 'file.txt'), 'embedded');
    } finally {
      process.umask(before);
    }

    expect((await stat(join(home, 'made'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(home, 'made', 'file.txt'))).mode & 0o777).toBe(0o644);
  });
});
