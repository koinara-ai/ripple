import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileSkillCopies } from '@/configuration/infrastructure/adapters/FileSkillCopies';
import { SkillCommandHandler } from '@/skill/infrastructure/cli/SkillCommandHandler';
import { skillText } from '@/skill/infrastructure/skillText';

describe('The skill copies on disk', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-skill-copies-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('finds no current copy in a folder without the skill', async () => {
    const skillCopies = new FileSkillCopies('# the skill\n');

    const current = await skillCopies.isCurrent(join(folder, 'skills'));

    expect(current).toBe(false);
  });

  it('finds a copy with the same text current', async () => {
    await mkdir(join(folder, 'ripple'));
    await writeFile(join(folder, 'ripple', 'SKILL.md'), '# the skill\n');

    const current = await new FileSkillCopies('# the skill\n').isCurrent(folder);

    expect(current).toBe(true);
  });

  it('finds a copy with another text stale', async () => {
    await mkdir(join(folder, 'ripple'));
    await writeFile(join(folder, 'ripple', 'SKILL.md'), '# an older skill\n');

    const current = await new FileSkillCopies('# the skill\n').isCurrent(folder);

    expect(current).toBe(false);
  });

  it('replaces a stale copy with the skill of this binary', async () => {
    await mkdir(join(folder, 'ripple'));
    await writeFile(join(folder, 'ripple', 'SKILL.md'), '# an older skill\n');
    const skillCopies = new FileSkillCopies('# the skill\n');

    await skillCopies.install(folder);

    expect(await readFile(join(folder, 'ripple', 'SKILL.md'), 'utf8')).toBe('# the skill\n');
    expect(await skillCopies.isCurrent(folder)).toBe(true);
  });

  it('writes what ripple skill install --dir writes, at the same path', async () => {
    const byApply = join(folder, 'apply');
    const byInstall = join(folder, 'install');
    await new SkillCommandHandler('1.2.3', folder).install([byInstall]);

    await new FileSkillCopies(skillText).install(byApply);

    expect(await readFile(join(byApply, 'ripple', 'SKILL.md'), 'utf8')).toBe(
      await readFile(join(byInstall, 'ripple', 'SKILL.md'), 'utf8'),
    );
  });

  it('installs the skill in its folder, creating the folders it needs', async () => {
    const skillCopies = new FileSkillCopies('# the skill\n');

    await skillCopies.install(join(folder, 'project', '.agents', 'skills'));

    const copy = join(folder, 'project', '.agents', 'skills', 'ripple', 'SKILL.md');
    expect(await readFile(copy, 'utf8')).toBe('# the skill\n');
  });

  it('refuses to write through a file planted at its temporary path', async () => {
    const copy = join(folder, 'ripple', 'SKILL.md');
    await mkdir(join(folder, 'ripple'));
    await writeFile(copy, '# an older skill\n');
    await writeFile(join(folder, 'elsewhere'), '');
    await symlink(join(folder, 'elsewhere'), `${copy}.planted.tmp`);
    const skillCopies = new FileSkillCopies('# the skill\n', (target) => `${target}.planted.tmp`);

    const installing = skillCopies.install(folder);

    await expect(installing).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(join(folder, 'elsewhere'), 'utf8')).toBe('');
    expect(await readFile(copy, 'utf8')).toBe('# an older skill\n');
    expect((await lstat(`${copy}.planted.tmp`)).isSymbolicLink()).toBe(true);
  });

  it('leaves no temporary file when it cannot install the skill', async () => {
    await mkdir(join(folder, 'ripple', 'SKILL.md', 'inside'), { recursive: true });

    const installing = new FileSkillCopies('# the skill\n').install(folder);

    await expect(installing).rejects.toThrow();
    expect(await readdir(join(folder, 'ripple'))).toEqual(['SKILL.md']);
  });
});
