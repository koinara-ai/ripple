// Checks the reference page of ripple.toml against the schema the binary embeds (rules in
// ./configuration-reference.ts). Offline, and part of `bun run validate`.
//   bun scripts/check-configuration-reference.ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { referenceProblems } from './configuration-reference';

const root = join(import.meta.dir, '..');

const schema = JSON.parse(
  await readFile(join(root, 'src/configuration/infrastructure/file/ripple.schema.json'), 'utf8'),
);
const page = await readFile(
  join(root, 'website/src/content/docs/reference/configuration-file.md'),
  'utf8',
);
const problems = referenceProblems(schema, page);
problems.forEach((problem) => {
  console.error(problem);
});
if (problems.length > 0) {
  process.exit(1);
}
console.log('configuration reference: one entry per key of the schema, in its order');
