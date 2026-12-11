// The lines release-please rewrites on a release: in every file of `extra-files`, a line marked
// `x-release-please-version` must hold one version, with no `-` or `+` after it, and no version is
// marked as a block (issue #127).
import { join } from 'node:path';

const version = /\d+\.\d+\.\d+/g;

// release-please's generic updater rewrites only the first version on a marked line.
const countProblems = (line: string): string[] => {
  const count = line.match(version)?.length ?? 0;
  if (count === 0) {
    return ['holds no version, so release-please has nothing to rewrite: add one'];
  }
  if (count > 1) {
    return [`holds ${count} versions, and release-please rewrites only the first: keep one`];
  }
  return [];
};

// It reads `-` after a version as the start of a pre-release and `+` as the start of build metadata,
// and replaces them with the version.
const suffixProblems = (line: string): string[] => {
  const versionAndSign = new RegExp(`(${version.source})([-+])`);
  const signed = versionAndSign.exec(line);
  if (!signed) {
    return [];
  }
  const [, number, sign] = signed;
  const reading = sign === '+' ? 'build metadata' : 'a pre-release';
  return [
    `has "${sign}" after ${number}, which release-please reads as ${reading}: end the version with another character`,
  ];
};

const lineProblems = (line: string): string[] => {
  const marker = 'x-release-please-version';
  const blockMarker = 'x-release-please-start-version';
  if (line.includes(blockMarker)) {
    return [
      `opens a release-please block, whose lines this check does not read: mark each version line with ${marker} instead`,
    ];
  }
  return line.includes(marker) ? [...countProblems(line), ...suffixProblems(line)] : [];
};

export const versionLineProblems = (path: string, content: string): string[] =>
  content
    .split('\n')
    .flatMap((line, index) =>
      lineProblems(line).map((problem) => `${path}:${index + 1}: ${problem}`),
    );

// release-please takes an extra file as a path, or as an object that names its updater and path.
type ExtraFile = string | { path: string };
type ReleaseSettings = { 'extra-files'?: ExtraFile[] };
export type ReleasePleaseConfig = ReleaseSettings & { packages: Record<string, ReleaseSettings> };

export const extraFilePaths = (config: ReleasePleaseConfig): string[] =>
  Object.entries(config.packages).flatMap(([packagePath, settings]) =>
    (settings['extra-files'] ?? config['extra-files'] ?? []).map((file) =>
      join(packagePath, typeof file === 'string' ? file : file.path),
    ),
  );

export type VersionFile = { path: string; content: string };

export const extraFileProblems = (files: VersionFile[]): string[] => {
  if (files.length === 0) {
    return [
      'release-please-config.json lists no extra-files, so no version line is checked: list the files release-please rewrites',
    ];
  }
  return files.flatMap(({ path, content }) => versionLineProblems(path, content));
};
