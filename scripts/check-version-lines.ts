// Checks the lines release-please rewrites on a release (rules in ./version-lines.ts), in every
// file that release-please-config.json lists in `extra-files`. Offline, and part of `bun run validate`.
//   bun scripts/check-version-lines.ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extraFileProblems, extraFiles, type ReleasePleaseConfig } from './version-lines';

const root = join(import.meta.dir, '..');

const config: ReleasePleaseConfig = JSON.parse(
  await readFile(join(root, 'release-please-config.json'), 'utf8'),
);
const files = await Promise.all(
  extraFiles(config).map(async (file) => ({
    ...file,
    content: await readFile(join(root, file.path), 'utf8'),
  })),
);
const problems = extraFileProblems(files);
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  process.exit(1);
}
console.log(
  `version lines: every marked line and JSON version of ${files.map(({ path }) => path).join(', ')} holds one version`,
);
