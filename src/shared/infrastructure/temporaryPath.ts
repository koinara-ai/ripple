import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';

// The file a write goes to before it is renamed over its target: beside it, so the rename never
// crosses a volume, and named at random, so no one can plant a file or a link there first.
export type TemporaryPathOf = (path: string) => string;

export const temporaryPathFor: TemporaryPathOf = (path) => `${path}.${randomUUID()}.tmp`;

// After a failed write, removes the temporary file it created. A file that was already there,
// which the exclusive create refused, is someone else's and stays.
export const removeOwnTemporaryFile = async (path: string, error: unknown): Promise<void> => {
  // Stryker disable next-line ConditionalExpression,LogicalOperator: fs rejects only with Errors that carry a code, so the guard never decides
  const wasThere = error instanceof Error && 'code' in error && error.code === 'EEXIST';
  if (!wasThere) {
    await fs.rm(path, { force: true });
  }
};

// Writes a new file that must not exist yet, flushes it to disk, then renames it over the target:
// no reader ever sees half a file, and a crash soon after leaves the old file or the new one,
// never an empty one. `fs` is reached through its
// namespace so a test can spy on it.
export const replaceFile = async (
  path: string,
  content: string,
  {
    mode = 0o666,
    temporaryPathOf = temporaryPathFor,
  }: { mode?: number; temporaryPathOf?: TemporaryPathOf },
): Promise<void> => {
  const temporaryPath = temporaryPathOf(path);
  try {
    const handle = await fs.open(temporaryPath, 'wx', mode);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporaryPath, path);
  } catch (error) {
    await removeOwnTemporaryFile(temporaryPath, error);
    throw error;
  }
};
