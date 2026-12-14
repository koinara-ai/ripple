import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

// A socket path an agent's requests can name (ADRs 0022, 0028), checked before any connection: an
// absolute path, a socket itself and not a symbolic link to one, owned by the given user, the
// daemon's own. Anything else is refused with why, and nothing connects to it.
export const checkOwnSocket = async (socket: string, owner: number): Promise<void> => {
  if (!isAbsolute(socket)) {
    throw new Error(`refused ${socket}: it is not an absolute path`);
  }
  const entry = await lstat(socket).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error(`refused ${socket}: nothing is there`) : error;
  });
  if (!entry.isSocket()) {
    throw new Error(`refused ${socket}: it is not a socket`);
  }
  if (entry.uid !== owner) {
    throw new Error(`refused ${socket}: it is not owned by user ${owner}`);
  }
};
