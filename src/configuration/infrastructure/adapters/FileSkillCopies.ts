import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import { skillCopyPath } from '@/configuration/infrastructure/skillCopyPath';
import {
  removeOwnTemporaryFile,
  type TemporaryPathOf,
  temporaryPathFor,
} from '@/configuration/infrastructure/temporaryPath';

// The copies of the skill embedded in this binary (ADR 0007), in the skill folders the
// configuration file names (ADR 0024). A copy is replaced whole, as `ripple skill install` does.
export class FileSkillCopies implements SkillCopies {
  constructor(
    private readonly skillText: string,
    private readonly temporaryPathOf: TemporaryPathOf = temporaryPathFor,
  ) {}

  async isCurrent(folder: string): Promise<boolean> {
    const copy = await readFile(skillCopyPath(folder), 'utf8').catch(() => '');
    return copy === this.skillText;
  }

  async install(folder: string): Promise<void> {
    const path = skillCopyPath(folder);
    const temporaryPath = this.temporaryPathOf(path);
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temporaryPath, this.skillText, { flag: 'wx' });
      await rename(temporaryPath, path);
    } catch (error) {
      await removeOwnTemporaryFile(temporaryPath, error);
      throw error;
    }
  }
}
