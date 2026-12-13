import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import { installCopies } from '@/shared/infrastructure/embeddedCopies';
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

  install(skillDirectories: string[]): Promise<CommandOutput> {
    const targets =
      skillDirectories.length > 0
        ? skillDirectories
        : FileSkillCopies.userFolders(this.homeDirectory);
    return installCopies(targets, {
      what: 'the ripple skill',
      version: this.version,
      pathOf: FileSkillCopies.pathOf,
      install: (folder) => this.skillCopies.install(folder),
    });
  }
}
