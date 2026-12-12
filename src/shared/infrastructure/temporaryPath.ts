import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';

// The file a write goes to before it is renamed over its target: beside it, so the rename never
// crosses a volume, and named at random, so no one can plant a file or a link there first.
export type TemporaryPathOf = (path: string) => string;

export const temporaryPathFor: TemporaryPathOf = (path) => `${path}.${randomUUID()}.tmp`;

// After a failed write, removes the temporary file it created. A file that was already there,
// which the exclusive create refused, is someone else's and stays.
export const removeOwnTemporaryFile = async (path: string, error: unknown): Promise<void> => {
  const wasThere = error instanceof Error && 'code' in error && error.code === 'EEXIST';
  if (!wasThere) {
    await rm(path, { force: true });
  }
};
