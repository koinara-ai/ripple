import { mkdir, stat } from 'node:fs/promises';

// ADR 0016: the data directory holds the store and the operator token, so only its owner may use it.
// Windows has no mode bits: the profile's inherited ACL already admits only the user.
const groupAndOtherBits = 0o077;

export const preparePrivateDataDirectory = async (directory: string): Promise<void> => {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    return;
  }
  const { mode, uid } = await stat(directory);
  if (uid !== process.getuid?.()) {
    throw new Error(
      `The data directory ${directory} belongs to another user (uid ${uid}). Choose a directory of your own with --data-dir, or change its owner.`,
    );
  }
  if ((mode & groupAndOtherBits) !== 0) {
    const permissions = (mode & 0o777).toString(8);
    throw new Error(
      `The data directory ${directory} is open to other users (mode ${permissions}). Run chmod 700 ${directory}, then start ripple serve again.`,
    );
  }
};
