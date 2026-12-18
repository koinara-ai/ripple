import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Place } from './headless-harnesses';
import { removeOnce } from './live-processes';

// The real run's sessions work in a folder of the operating system's temporary directory, outside
// any checkout: no harness walks up into the repository or its AGENTS.md, and an interrupted run
// leaves nothing with the agents' tokens. Only a failed run's curated evidence stays, in the
// checkout's ignored dist/.
export const stagedPlaces = (folder: string): Place & { dataDirectory: string } => ({
  workspace: join(folder, 'workspace'),
  runDirectory: folder,
  configuration: join(folder, 'harness-config'),
  dataDirectory: join(folder, 'data'),
});

export const failedEvidenceIn = (root: string, stamp: string) =>
  join(root, 'dist', 'real-run', stamp, 'evidence');

export const stageRun = async () => {
  const temporary = { alias: tmpdir(), real: await realpath(tmpdir()) };
  const folder = await mkdtemp(join(temporary.real, 'ripple-real-run-'));
  return {
    folder,
    temporary,
    places: stagedPlaces(folder),
    remove: removeOnce(() => rm(folder, { recursive: true, force: true })),
  };
};
