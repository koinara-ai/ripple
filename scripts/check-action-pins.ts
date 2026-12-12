// Refuses a third-party action on a moving tag in any workflow or local action (rules in
// ./action-pins.ts). Offline, and part of `bun run validate`.
//   bun scripts/check-action-pins.ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { actionPinProblems } from './action-pins';

const root = join(import.meta.dir, '..');
const paths = await Array.fromAsync(
  new Bun.Glob('.github/{workflows,actions}/**/*.{yml,yaml}').scan({ cwd: root, dot: true }),
);
const problems = (
  await Promise.all(
    paths.map(async (path) => actionPinProblems(path, await readFile(join(root, path), 'utf8'))),
  )
).flat();
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  process.exit(1);
}
console.log(`action pins: every third-party action in ${paths.length} files names a commit`);
