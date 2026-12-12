import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileSkillCopies } from '@/skill/infrastructure/adapters/FileSkillCopies';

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

  it('replaces a stale copy with a new file holding the skill of this binary', async () => {
    await mkdir(join(folder, 'ripple'));
    await writeFile(join(folder, 'ripple', 'SKILL.md'), '# an older skill\n');
    const olderFile = (await stat(join(folder, 'ripple', 'SKILL.md'))).ino;
    const skillCopies = new FileSkillCopies('# the skill\n');

    await skillCopies.install(folder);

    expect(await readFile(join(folder, 'ripple', 'SKILL.md'), 'utf8')).toBe('# the skill\n');
    expect((await stat(join(folder, 'ripple', 'SKILL.md'))).ino).not.toBe(olderFile);
    expect(await skillCopies.isCurrent(folder)).toBe(true);
  });

  it('installs the skill in its folder, creating the folders it needs', async () => {
    const skillCopies = new FileSkillCopies('# the skill\n');

    await skillCopies.install(join(folder, 'project', '.agents', 'skills'));

    const copy = join(folder, 'project', '.agents', 'skills', 'ripple', 'SKILL.md');
    expect(await readFile(copy, 'utf8')).toBe('# the skill\n');
  });

  it('leaves no temporary file when it cannot install the skill', async () => {
    await mkdir(join(folder, 'ripple', 'SKILL.md', 'inside'), { recursive: true });

    const installing = new FileSkillCopies('# the skill\n').install(folder);

    await expect(installing).rejects.toThrow();
    expect(await readdir(join(folder, 'ripple'))).toEqual(['SKILL.md']);
  });
});
