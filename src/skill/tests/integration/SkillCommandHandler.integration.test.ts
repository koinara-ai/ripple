import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillCommandHandler } from '@/skill/infrastructure/cli/SkillCommandHandler';
import { skillText } from '@/skill/infrastructure/skillText';

describe('The skill command handler', () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ripple-skill-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('installs the embedded skill for every harness under the home directory by default', async () => {
    const handler = new SkillCommandHandler('1.2.3', home);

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

    await new SkillCommandHandler('1.2.3', home).install([directory]);

    expect(await readFile(join(directory, 'ripple', 'SKILL.md'), 'utf8')).toBe(skillText);
    expect((await readdir(join(directory, 'ripple'))).toSorted()).toEqual([
      'SKILL.md',
      'notes.txt',
    ]);
    expect(await readdir(home)).toEqual(['project']);
  });

  it('replaces an older copy with a new file, never rewriting it in place', async () => {
    const path = join(home, 'skills', 'ripple', 'SKILL.md');
    await mkdir(join(home, 'skills', 'ripple'), { recursive: true });
    await writeFile(path, 'an older skill');
    const olderFile = (await stat(path)).ino;

    await new SkillCommandHandler('1.2.3', home).install([join(home, 'skills')]);

    expect(await readFile(path, 'utf8')).toBe(skillText);
    expect((await stat(path)).ino).not.toBe(olderFile);
  });

  it('refuses a skill directory it cannot write, naming the path and leaving no temporary file', async () => {
    const blocked = join(home, 'blocked');
    await writeFile(blocked, 'a file, not a directory');

    const install = new SkillCommandHandler('1.2.3', home).install([blocked]);

    await expect(install).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringContaining(
        `Cannot install the ripple skill at ${join(blocked, 'ripple', 'SKILL.md')}`,
      ),
    });
    expect(await readdir(home)).toEqual(['blocked']);
  });

  it('names the copies it already installed when a later directory fails', async () => {
    const written = join(home, 'good');
    const blocked = join(home, 'blocked');
    await writeFile(blocked, 'a file, not a directory');

    const install = new SkillCommandHandler('1.2.3', home).install([written, blocked]);

    await expect(install).rejects.toMatchObject({
      message: expect.stringContaining(
        `Already installed at ${join(written, 'ripple', 'SKILL.md')}.`,
      ),
    });
  });

  it('prints the embedded skill as it is', () => {
    const handler = new SkillCommandHandler('1.2.3', home);

    const output = handler.print();

    expect(output).toEqual({ stdout: skillText, stderr: '' });
  });
});
