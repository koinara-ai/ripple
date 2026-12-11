import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CommandFailure, type CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import { skillText } from '@/skill/infrastructure/skillText';

// `ripple skill install | print` (ADR 0007): needs neither the daemon nor a token. Install writes
// <dir>/ripple/SKILL.md atomically and touches nothing else; with no --dir it writes the two
// folders that reach every surveyed harness.
export class SkillCommandHandler {
  constructor(
    private readonly version: string,
    private readonly homeDirectory: string,
  ) {}

  print(): CommandOutput {
    return { stdout: skillText, stderr: '' };
  }

  async install(skillDirectories: string[]): Promise<CommandOutput> {
    const targets =
      skillDirectories.length > 0
        ? skillDirectories
        : [
            join(this.homeDirectory, '.agents', 'skills'),
            join(this.homeDirectory, '.claude', 'skills'),
          ];
    const written = await targets.reduce<Promise<string[]>>(async (previous, directory) => {
      const paths = await previous;
      return [...paths, await this.writeSkill(directory, paths)];
    }, Promise.resolve([]));
    const lines = written.map((path) => `Installed the ripple skill ${this.version} at ${path}\n`);
    return { stdout: lines.join(''), stderr: '' };
  }

  private async writeSkill(skillDirectory: string, alreadyWritten: string[]): Promise<string> {
    const folder = join(skillDirectory, 'ripple');
    const path = join(folder, 'SKILL.md');
    const temporaryPath = `${path}.${process.pid}.tmp`;
    try {
      await mkdir(folder, { recursive: true });
      await writeFile(temporaryPath, skillText);
      await rename(temporaryPath, path);
      return path;
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      const reason = error instanceof Error ? error.message : String(error);
      const done =
        alreadyWritten.length === 0 ? '' : ` Already installed at ${alreadyWritten.join(', ')}.`;
      throw new CommandFailure(`Cannot install the ripple skill at ${path}: ${reason}.${done}`, 1);
    }
  }
}
