import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import {
  replaceFile,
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
    await mkdir(dirname(path), { recursive: true });
    await replaceFile(path, this.skillText, { temporaryPathOf: this.temporaryPathOf });
  }
}
