import { accessSync, constants, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, resolve } from 'node:path';
import {
  type Configuration,
  type Home,
  type ProgramKind,
  type Programs,
  parseConfiguration,
} from '@/configuration/infrastructure/file/parseConfiguration';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonSettings } from '@/shared/infrastructure/daemon/daemonSettings';

const isMissing = (error: unknown) =>
  // Stryker disable next-line ConditionalExpression,LogicalOperator: tsc rejects it, the guard narrows error to read its code
  error instanceof Error &&
  'code' in error &&
  (error.code === 'ENOENT' || error.code === 'ENOTDIR');

// What a hook's run names on this machine: a file this process may execute, or why not.
const programAt = (path: string): ProgramKind => {
  try {
    if (statSync(path).isDirectory()) {
      return 'folder';
    }
  } catch (error) {
    return isMissing(error) ? 'missing' : 'unreadable';
  }
  try {
    accessSync(path, constants.X_OK);
    return 'program';
  } catch {
    return 'not executable';
  }
};

// The programs a reading process finds: a bare command only on the absolute entries of its PATH,
// so the file means the same from any working directory.
const programsOn = (searchPath: string): Programs => {
  const absolute = searchPath.split(delimiter).filter((entry) => isAbsolute(entry));
  return {
    programAt,
    // Bun finds nothing on an empty PATH (measured with Bun 1.4.5), so no entry left finds none.
    which: (command) => Maybe.fromNullable(Bun.which(command, { PATH: absolute.join(delimiter) })),
  };
};

// A read for the daemon's settings alone checks no program: an operator who cannot start a hook
// must still reach the daemon to see and release what it holds (ADR 0025, "The reader").
const anyProgram: Programs = {
  programAt: () => 'program',
  which: (command) => Maybe.some(command),
};

const readSource = (path: string) =>
  readFile(path, 'utf8').catch((error: unknown) => {
    // Stryker disable next-line ConditionalExpression,LogicalOperator: tsc rejects it, the guard narrows error to read its code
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

const parse = async (path: string, home: Home, programs: Programs): Promise<Configuration> => {
  const parsed = parseConfiguration(await readSource(path), {
    ...home,
    ...programs,
    directory: dirname(resolve(path)),
  });
  if (parsed.kind === 'invalid') {
    const lines = parsed.errors.map((error) => `${path}:${error.line}: ${error.message}`);
    throw new CommandFailure(lines.join('\n'), 1);
  }
  return parsed.configuration;
};

// The configuration file on disk (ADR 0024): `ripple config check`, `ripple apply` and
// `ripple serve --config` read it the same way, a hook's run resolved on the PATH given, and
// refuse it with every error as <path>:<line>: <message>, the form editors and terminals link to.
export class ConfigurationFile {
  static read(path: string, home: Home, searchPath: string): Promise<Configuration> {
    return parse(path, home, programsOn(searchPath));
  }

  static async readSettings(path: string, home: Home): Promise<DaemonSettings> {
    return (await parse(path, home, anyProgram)).daemon;
  }
}
