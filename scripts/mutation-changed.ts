// The files a changed-files mutation run mutates.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import strykerConfig from '../stryker.config.json';
import { endGroup } from './headless-harnesses';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import { runOrThrow } from './processes';

// The setup decides every result: the config, this script, the workflow, the files that pin
// Stryker, its runner, Bun and bun test, and tsconfig.json, whose paths resolve @/ in the sandbox.
// A change to it alone gets Stryker's dry run, which proves the setup in minutes; the whole of src/
// outlasts a hosted job and stays the release PR's run (ADR 0036).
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
): string[] | 'dry-run' => {
  const sources = changed.filter((path) => isMutated(path) && exists(path));
  return sources.length === 0 && changed.some((path) => mutationSetup.includes(path))
    ? 'dry-run'
    : sources;
};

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
  fileDiff: (forkPoint: string, file: string) => [
    'git',
    'diff',
    '-U0',
    '--no-renames',
    forkPoint,
    '--',
    file,
  ],
};

// shortcut: Stryker splits --mutate on commas and reads globs, so a path with a comma or a glob
// character would be split or expanded; none exists under src/. Upgrade if one ever does.
// A changed-files run judges only the changed lines (survivorsOnChangedLines), so it runs under a
// copy of the config without thresholds.break: a changed file's old survivors are not the change's.
export const strykerCommand = (
  files: string[] | 'dry-run',
  configWithoutBreak: string,
): string[] =>
  files === 'dry-run'
    ? ['bun', 'run', 'mutation', '--dryRunOnly']
    : ['bun', 'run', 'mutation', configWithoutBreak, '--mutate', files.join(',')];

// The new-side lines of `git diff -U0` on one file. No hunk means a file git does not track yet, or a
// mode change: the whole file counts as changed.
export const changedLines = (fileDiff: string): Set<number> | 'all' => {
  const hunks = [...fileDiff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)];
  if (hunks.length === 0) {
    return 'all';
  }
  return new Set(
    hunks.flatMap(([, start, count]) =>
      Array.from({ length: Number(count ?? 1) }, (_, index) => Number(start) + index),
    ),
  );
};

type MutationReport = {
  files: Record<
    string,
    {
      mutants: {
        status: string;
        mutatorName: string;
        location: { start: { line: number }; end: { line: number } };
      }[];
    }
  >;
};

// The mutants a test should have killed, on a line the change added or changed. A mutant counts
// when any of its lines changed: a changed statement has no mutant of its own, only its block's.
export const survivorsOnChangedLines = (
  report: MutationReport,
  changed: Record<string, Set<number> | 'all'>,
): string[] =>
  Object.entries(report.files).flatMap(([file, { mutants }]) => {
    const lines = changed[file];
    return mutants
      .filter(
        ({ status, location }) =>
          (status === 'Survived' || status === 'NoCoverage') &&
          lines !== undefined &&
          (lines === 'all' ||
            [...lines].some((line) => line >= location.start.line && line <= location.end.line)),
      )
      .map(
        ({ status, mutatorName, location }) =>
          `${file}:${location.start.line} ${status} ${mutatorName}`,
      );
  });

// bun scripts/mutation-changed.ts [base]: mutates the files changed since <base>, origin/main by
// default, in committed, staged, unstaged and untracked work, and fails on a survivor on a changed
// line. A change to the setup alone gets the dry run instead, which mutates nothing.
if (import.meta.main) {
  try {
    const base = Bun.argv[2] ?? 'origin/main';
    const read = async (command: string[]) => (await runOrThrow(command)).stdout;
    const forkPoint = (await read(gitCommands.forkPoint(base))).trim();
    const changed = changedPaths(
      await read(gitCommands.changed(forkPoint)),
      await read(gitCommands.untracked),
    );
    const files = filesToMutate(changed, existsSync);
    if (files !== 'dry-run' && files.length === 0) {
      console.log(
        `No file that stryker.config.json mutates changed since ${base}: nothing to mutate.`,
      );
      process.exit(0);
    }
    const folder = mkdtempSync(join(tmpdir(), 'ripple-mutation-'));
    const configWithoutBreak = join(folder, 'stryker.config.json');
    await Bun.write(
      configWithoutBreak,
      JSON.stringify({
        ...strykerConfig,
        thresholds: { ...strykerConfig.thresholds, break: null },
      }),
    );
    // Stryker and its workers lead a process group of their own, stopped whole on SIGINT, SIGTERM
    // or SIGHUP. A SIGKILL of this script, or of its group, leaves them running: stop them by hand.
    const live = new LiveProcesses();
    const settle = stopOnInterruption(
      live,
      async () => rmSync(folder, { recursive: true, force: true }),
      'the Stryker run',
    );
    const stryker = Bun.spawn(strykerCommand(files, configWithoutBreak), {
      stdio: ['inherit', 'inherit', 'inherit'],
      detached: true,
    });
    live.track(() => endGroup(stryker.pid, 5000));
    const exitCode = await stryker.exited;
    await settle();
    if (exitCode !== 0 || files === 'dry-run') {
      process.exit(exitCode);
    }
    const changedByFile = Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [
          file,
          changedLines(await read(gitCommands.fileDiff(forkPoint, file))),
        ]),
      ),
    );
    const survivors = survivorsOnChangedLines(
      await Bun.file('reports/mutation/mutation.json').json(),
      changedByFile,
    );
    if (survivors.length > 0) {
      console.error(`Mutants that survived on a changed line:\n${survivors.join('\n')}`);
      process.exit(1);
    }
    console.log('No mutant survived on a changed line.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
