// Scans docs/evidence/ for personal data (rules in ./evidence-privacy.ts). Offline, and part of
// `bun run validate` and the pre-commit hook.
//   bun scripts/check-evidence-privacy.ts
import { readdir, readFile } from 'node:fs/promises';
import { homedir, hostname, userInfo } from 'node:os';
import { join, relative } from 'node:path';
import { evidenceProblems } from './evidence-privacy';

const root = join(import.meta.dir, '..');
// A CI runner's user and host names ("runner") are ordinary words, and no personal run happens there.
const onCi = process.env.CI === 'true';
const operator = {
  home: homedir(),
  user: onCi ? '' : userInfo().username,
  host: onCi ? '' : (hostname().split('.')[0] ?? ''),
};

const files = (await readdir(join(root, 'docs/evidence'), { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));
const problems = (
  await Promise.all(
    files.map(async (file) =>
      evidenceProblems(relative(root, file), await readFile(file, 'utf8'), operator),
    ),
  )
).flat();
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  process.exit(1);
}
console.log(`evidence privacy: ${files.length} files under docs/evidence/ hold no personal data`);
