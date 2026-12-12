import { CommandFailure, type CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import { FileSkillCopies } from '@/skill/infrastructure/adapters/FileSkillCopies';
import { skillText } from '@/skill/infrastructure/skillText';

// `ripple skill install | print` (ADR 0007): needs neither the daemon nor a token. Install writes
// <dir>/ripple/SKILL.md atomically and touches nothing else; with no --dir it writes the two
// folders that reach every surveyed harness.
export class SkillCommandHandler {
  constructor(
    private readonly version: string,
    private readonly homeDirectory: string,
    private readonly skillCopies: FileSkillCopies,
  ) {}

  print(): CommandOutput {
    return { stdout: skillText, stderr: '' };
  }

  async install(skillDirectories: string[]): Promise<CommandOutput> {
    const targets =
      skillDirectories.length > 0
        ? skillDirectories
        : FileSkillCopies.userFolders(this.homeDirectory);
    const written = await targets.reduce<Promise<string[]>>(async (previous, directory) => {
      const paths = await previous;
      return [...paths, await this.installIn(directory, paths)];
    }, Promise.resolve([]));
    const lines = written.map((path) => `Installed the ripple skill ${this.version} at ${path}\n`);
    return { stdout: lines.join(''), stderr: '' };
  }

  private async installIn(directory: string, alreadyWritten: string[]): Promise<string> {
    const path = FileSkillCopies.pathOf(directory);
    try {
      await this.skillCopies.install(directory);
      return path;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const done =
        alreadyWritten.length === 0 ? '' : ` Already installed at ${alreadyWritten.join(', ')}.`;
      throw new CommandFailure(`Cannot install the ripple skill at ${path}: ${reason}.${done}`, 1);
    }
  }
}
