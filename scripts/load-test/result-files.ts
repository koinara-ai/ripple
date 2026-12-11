import { Database } from 'bun:sqlite';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LoadOptions } from './options';
import { judgeStore, type Merged, type RunResult, type StoredMessage } from './results';

// A run's store read once the daemon has let it go, and its result written as JSON.

// Read-only, and only after the daemon exited: ADR 0012 lets nothing else open a running store.
export const checkStore = (path: string, merged: Merged, unreportedAgents: Set<string>) => {
  const database = new Database(path, { readonly: true });
  try {
    const stored = database
      .query<StoredMessage, []>(
        `select id, state, sender, recipient, idempotency_key as idempotencyKey from messages`,
      )
      .all();
    return judgeStore(stored, merged, unreportedAgents);
  } finally {
    database.close();
  }
};

export const saveResult = async (result: RunResult, options: LoadOptions) => {
  const directory = join(options.out, result.label);
  await writeFile(join(directory, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
};
