import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { FileSkillCopies } from '@/skill/infrastructure/adapters/FileSkillCopies';
import { SkillCommandHandler } from '@/skill/infrastructure/cli/SkillCommandHandler';
import { skillText } from '@/skill/infrastructure/skillText';

const expectedRefusal = (): never => {
  throw new Error('The install succeeded where it should have been refused.');
};

describe('The skill command handler', () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ripple-skill-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('installs the embedded skill for every harness under the home directory by default', async () => {
    const handler = new SkillCommandHandler('1.2.3', home, new FileSkillCopies(skillText));

    const output = await handler.install([]);

    const paths = [
      join(home, '.agents', 'skills', 'ripple', 'SKILL.md'),
      join(home, '.claude', 'skills', 'ripple', 'SKILL.md'),
    ];
    expect(await Promise.all(paths.map((path) => readFile(path, 'utf8')))).toEqual([
      skillText,
      skillText,
    ]);
    expect(output).toEqual({
      stdout: paths.map((path) => `Installed the ripple skill 1.2.3 at ${path}\n`).join(''),
      stderr: '',
    });
  });

  it('installs only into the given skill directories, touching no other file', async () => {
    const directory = join(home, 'project', '.opencode', 'skills');
    await mkdir(join(directory, 'ripple'), { recursive: true });
    await writeFile(join(directory, 'ripple', 'notes.txt'), 'kept');

    await new SkillCommandHandler('1.2.3', home, new FileSkillCopies(skillText)).install([
      directory,
    ]);

    expect(await readFile(join(directory, 'ripple', 'SKILL.md'), 'utf8')).toBe(skillText);
    expect((await readdir(join(directory, 'ripple'))).toSorted()).toEqual([
      'SKILL.md',
      'notes.txt',
    ]);
    expect(await readdir(home)).toEqual(['project']);
  });

  it('refuses a skill directory it cannot write, naming the path and leaving no temporary file', async () => {
    const blocked = join(home, 'blocked');
    await writeFile(blocked, 'a file, not a directory');

    const failure = await new SkillCommandHandler('1.2.3', home, new FileSkillCopies(skillText))
      .install([blocked])
      .then(expectedRefusal, (error: CommandFailure) => error);

    expect(failure).toBeInstanceOf(CommandFailure);
    expect(failure).toMatchObject({ exitCode: 1 });
    expect(failure.message).toStartWith(
      `Cannot install the ripple skill at ${join(blocked, 'ripple', 'SKILL.md')}: `,
    );
    expect(failure.message).toEndWith('.');
    expect(failure.message).not.toContain('Already installed');
    expect(await readdir(home)).toEqual(['blocked']);
  });

  it('names the copies it already installed when a later directory fails', async () => {
    const written = [join(home, 'first'), join(home, 'second')];
    const blocked = join(home, 'blocked');
    await writeFile(blocked, 'a file, not a directory');

    const failure = await new SkillCommandHandler('1.2.3', home, new FileSkillCopies(skillText))
      .install([...written, blocked])
      .then(expectedRefusal, (error: CommandFailure) => error);

    const copies = written.map((folder) => join(folder, 'ripple', 'SKILL.md'));
    expect(failure.message).toEndWith(`. Already installed at ${copies.join(', ')}.`);
  });

  it('refuses to write through a link planted at its temporary path', async () => {
    const copy = join(home, 'shared', 'ripple', 'SKILL.md');
    await mkdir(join(home, 'shared', 'ripple'), { recursive: true });
    await writeFile(join(home, 'victim.txt'), 'kept');
    await symlink(join(home, 'victim.txt'), `${copy}.planted.tmp`);
    const skillCopies = new FileSkillCopies(skillText, (target) => `${target}.planted.tmp`);

    const install = new SkillCommandHandler('1.2.3', home, skillCopies).install([
      join(home, 'shared'),
    ]);

    await expect(install).rejects.toMatchObject({
      message: expect.stringContaining(`Cannot install the ripple skill at ${copy}`),
    });
    expect(await readFile(join(home, 'victim.txt'), 'utf8')).toBe('kept');
    expect((await lstat(`${copy}.planted.tmp`)).isSymbolicLink()).toBe(true);
  });

  it('prints the embedded skill as it is', () => {
    const handler = new SkillCommandHandler('1.2.3', home, new FileSkillCopies(skillText));

    const output = handler.print();

    expect(output).toEqual({ stdout: skillText, stderr: '' });
  });
});
