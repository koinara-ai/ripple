import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  type Configuration,
  parseConfiguration,
} from '@/configuration/infrastructure/file/parseConfiguration';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';

// The configuration file on disk (ADR 0024): `ripple config check`, `ripple apply` and
// `ripple serve --config` read it the same way, and refuse it with every error as
// <path>:<line>: <message>, the form editors and terminals link to.
export class ConfigurationFile {
  static async read(path: string, homeDirectory: string): Promise<Configuration> {
    const source = await readFile(path, 'utf8').catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new CommandFailure(
          `There is no configuration file at ${path}. Write one, or name it with --config.`,
          1,
        );
      }
      throw new CommandFailure(
        `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
        1,
      );
    });
    const parsed = parseConfiguration(source, {
      directory: dirname(resolve(path)),
      homeDirectory,
    });
    if (parsed.kind === 'invalid') {
      const lines = parsed.errors.map((error) => `${path}:${error.line}: ${error.message}`);
      throw new CommandFailure(lines.join('\n'), 1);
    }
    return parsed.configuration;
  }
}
