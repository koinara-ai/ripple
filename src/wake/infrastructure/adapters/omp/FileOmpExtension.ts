import { join, resolve } from 'node:path';
import { writeEmbeddedFile } from '@/shared/infrastructure/embeddedCopies';
import { type TemporaryPathOf, temporaryPathFor } from '@/shared/infrastructure/temporaryPath';

// The OMP extension embedded in this binary (ADR 0043), written where OMP loads extensions from:
// the `extensions/` folder of an OMP configuration folder.
export class FileOmpExtension {
  constructor(
    private readonly extensionText: string,
    private readonly temporaryPathOf: TemporaryPathOf = temporaryPathFor,
  ) {}

  static pathOf(folder: string): string {
    return join(folder, 'extensions', 'ripple.ts');
  }

  // OMP's user agent folder, by its own rule for the default profile: PI_CODING_AGENT_DIR when
  // set, else `<home>/<PI_CONFIG_DIR or .omp>/agent`. A named profile's folder is given with --dir.
  static agentFolder(
    environment: Readonly<Record<string, string | undefined>>,
    homeDirectory: string,
  ): string {
    const override = environment.PI_CODING_AGENT_DIR;
    if (override) {
      return resolve(override);
    }
    return resolve(homeDirectory, environment.PI_CONFIG_DIR || '.omp', 'agent');
  }

  install(folder: string): Promise<void> {
    return writeEmbeddedFile(
      FileOmpExtension.pathOf(folder),
      this.extensionText,
      this.temporaryPathOf,
    );
  }
}
