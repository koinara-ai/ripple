// The files a changed-files mutation run mutates.
import { existsSync } from 'node:fs';
import strykerConfig from '../stryker.config.json';
import { endGroup } from './headless-harnesses';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import { runOrThrow } from './processes';

// The setup decides every result, so a change to it is checked against the whole of src/: the
// config, this script, the workflow, the files that pin Stryker, its runner, Bun and bun test, and
// tsconfig.json, whose paths resolve @/ in the sandbox.
const mutationSetup = [
  'stryker.config.json',
  'scripts/mutation-changed.ts',
  '.github/workflows/mutation.yml',
  'package.json',
  'bun.lock',
  'bunfig.toml',
  '.bun-version',
  'tsconfig.json',
];

// The config's own mutate globs decide, so a file it leaves out stays out of a changed-files run.
const included = strykerConfig.mutate
  .filter((pattern) => !pattern.startsWith('!'))
  .map((pattern) => new Bun.Glob(pattern));
const excluded = strykerConfig.mutate
  .filter((pattern) => pattern.startsWith('!'))
  .map((pattern) => new Bun.Glob(pattern.slice(1)));
const isMutated = (path: string) =>
  included.some((glob) => glob.match(path)) && !excluded.some((glob) => glob.match(path));

export const filesToMutate = (
  changed: string[],
  exists: (path: string) => boolean,
): string[] | 'all' =>
  changed.some((path) => mutationSetup.includes(path))
    ? 'all'
    : changed.filter((path) => isMutated(path) && exists(path));

// git lists paths NUL-separated (-z), each whole, since it quotes a path with special bytes otherwise.
export const changedPaths = (diffOutput: string, untrackedOutput: string): string[] =>
  `${diffOutput}${untrackedOutput}`.split('\0').filter((path) => path !== '');

// The git commands that list a branch's changes. The fork point is where the branch left base, so
// the diff holds the branch's own changes, committed or not, and none that base made since. Each
// path comes whole (-z), and a move as a deletion and an addition (--no-renames).
export const gitCommands = {
  forkPoint: (base: string) => ['git', 'merge-base', base, 'HEAD'],
  changed: (forkPoint: string) => ['git', 'diff', '--name-only', '--no-renames', '-z', forkPoint],
  untracked: ['git', 'ls-files', '--others', '--exclude-standard', '-z'],
};

// shortcut: Stryker splits --mutate on commas and reads globs, so a path with a comma or a glob
// character would be split or expanded; none exists under src/. Upgrade if one ever does.
export const strykerCommand = (files: string[] | 'all'): string[] | 'nothing' => {
  if (files === 'all') {
    return ['bun', 'run', 'mutation'];
  }
  return files.length === 0 ? 'nothing' : ['bun', 'run', 'mutation', '--mutate', files.join(',')];
};

// bun scripts/mutation-changed.ts [base]: mutates the files changed since <base>, origin/main by
// default, in committed, staged, unstaged and untracked work.
if (import.meta.main) {
  try {
    const base = Bun.argv[2] ?? 'origin/main';
    const read = async (command: string[]) => (await runOrThrow(command)).stdout;
    const forkPoint = (await read(gitCommands.forkPoint(base))).trim();
    const changed = changedPaths(
      await read(gitCommands.changed(forkPoint)),
      await read(gitCommands.untracked),
    );
    const command = strykerCommand(filesToMutate(changed, existsSync));
    if (command === 'nothing') {
      console.log(
        `No file that stryker.config.json mutates changed since ${base}: nothing to mutate.`,
      );
      process.exit(0);
    }
    // Stryker and its workers lead a process group of their own, stopped whole on SIGINT, SIGTERM
    // or SIGHUP. A SIGKILL of this script, or of its group, leaves them running: stop them by hand.
    const live = new LiveProcesses();
    const settle = stopOnInterruption(live, async () => {}, 'the Stryker run');
    const stryker = Bun.spawn(command, {
      stdio: ['inherit', 'inherit', 'inherit'],
      detached: true,
    });
    live.track(() => endGroup(stryker.pid, 5000));
    const exitCode = await stryker.exited;
    await settle();
    process.exit(exitCode);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
