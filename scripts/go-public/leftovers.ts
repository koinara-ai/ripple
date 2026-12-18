import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const prefix = 'ripple-go-public-';

// A SIGKILL skips the audit's own cleanup: the next run removes what the killed one left.
export const removeLeftovers = async (folder: string): Promise<string[]> => {
  const left = (await readdir(folder)).filter((name) => name.startsWith(prefix));
  await Promise.all(left.map((name) => rm(join(folder, name), { recursive: true, force: true })));
  return left;
};
