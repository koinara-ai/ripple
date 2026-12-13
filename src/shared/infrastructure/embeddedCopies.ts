import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { CommandFailure, type CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import {
  replaceFile,
  type TemporaryPathOf,
  temporaryPathFor,
} from '@/shared/infrastructure/temporaryPath';

// A file embedded in this binary, written where a harness reads it: the skill (ADR 0007) and the
// OMP extension (ADR 0043). It is replaced whole, readable by all and writable only by its owner,
// in a folder made the same way, so a group-writable umask cannot let another user change what an
// agent or a harness then reads or runs.
export const writeEmbeddedFile = async (
  path: string,
  text: string,
  temporaryPathOf: TemporaryPathOf = temporaryPathFor,
): Promise<void> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o755 });
  await replaceFile(path, text, { mode: 0o644, temporaryPathOf });
};

export type EmbeddedCopy = {
  // What the lines name, such as "the ripple skill", and its version, named on success.
  what: string;
  version: string;
  pathOf: (folder: string) => string;
  install: (folder: string) => Promise<void>;
};

// An install command over folders, in order: one line per file written, and a failure that names
// the file, the reason and the files already written before it.
export const installCopies = async (
  folders: string[],
  copy: EmbeddedCopy,
): Promise<CommandOutput> => {
  const written: string[] = [];
  for (const folder of folders) {
    const path = copy.pathOf(folder);
    try {
      await copy.install(folder);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const done = written.length === 0 ? '' : ` Already installed at ${written.join(', ')}.`;
      throw new CommandFailure(`Cannot install ${copy.what} at ${path}: ${reason}.${done}`, 1);
    }
    written.push(path);
  }
  return {
    stdout: written.map((path) => `Installed ${copy.what} ${copy.version} at ${path}\n`).join(''),
    stderr: '',
  };
};
