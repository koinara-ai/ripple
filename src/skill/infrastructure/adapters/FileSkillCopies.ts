import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import {
  removeOwnTemporaryFile,
  type TemporaryPathOf,
  temporaryPathFor,
} from '@/shared/infrastructure/temporaryPath';

// The copies of the skill embedded in this binary (ADR 0007): `ripple skill install` writes them,
// and `ripple apply` keeps the ones its configuration file names current (ADR 0024).
export class FileSkillCopies implements SkillCopies {
  constructor(
    private readonly skillText: string,
    private readonly temporaryPathOf: TemporaryPathOf = temporaryPathFor,
  ) {}

  static pathOf(folder: string): string {
    return join(folder, 'ripple', 'SKILL.md');
  }

  // The folders that reach every surveyed harness: `skill install` with no --dir, and "user" in
  // the configuration file.
  static userFolders(homeDirectory: string): string[] {
    return [
      resolve(homeDirectory, '.agents', 'skills'),
      resolve(homeDirectory, '.claude', 'skills'),
    ];
  }

  async isCurrent(folder: string): Promise<boolean> {
    return readFile(FileSkillCopies.pathOf(folder), 'utf8').then(
      (copy) => copy === this.skillText,
      () => false,
    );
  }

  async install(folder: string): Promise<void> {
    const path = FileSkillCopies.pathOf(folder);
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
