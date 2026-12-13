import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import { installCopies } from '@/shared/infrastructure/embeddedCopies';
import { FileOmpExtension } from '@/wake/infrastructure/adapters/omp/FileOmpExtension';

// `ripple wake install omp` (ADR 0043): needs neither the daemon nor a token. It writes
// <dir>/extensions/ripple.ts atomically and touches nothing else; with no --dir it writes into
// OMP's user agent folder.
export class WakeCommandHandler {
  constructor(
    private readonly version: string,
    private readonly homeDirectory: string,
    private readonly environment: Readonly<Record<string, string | undefined>>,
    private readonly extension: FileOmpExtension,
  ) {}

  installOmp(folders: string[]): Promise<CommandOutput> {
    const targets =
      folders.length > 0
        ? folders
        : [FileOmpExtension.agentFolder(this.environment, this.homeDirectory)];
    return installCopies(targets, {
      what: 'the ripple OMP extension',
      version: this.version,
      pathOf: FileOmpExtension.pathOf,
      install: (folder) => this.extension.install(folder),
    });
  }
}
