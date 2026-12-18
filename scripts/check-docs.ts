// Checks the site's cross-links and glossary words (rules in ./docs-checks.ts). Offline, and part of
// `bun run validate`.
//   bun scripts/check-docs.ts
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  avoidedWordProblems,
  avoidedWords,
  mentionables,
  mentionProblems,
  referenceEntryProblems,
} from './docs-checks';

const root = join(import.meta.dir, '..');
const docs = join(root, 'website/src/content/docs');

// _Avoid_ words the site uses in an ordinary sense, or as another product's own term (Herdr's pane,
// a harness's plugin, a service manager's service). Every other word of an _Avoid_ list fails the
// check, so a word joins this list only after a review of each of its uses.
const allowed = new Set<string>([
  'alert',
  'allow',
  'archive',
  'ask',
  'block',
  'blocked',
  'cancel',
  'cancelled',
  'channel',
  'client',
  'close',
  'closed',
  'connection',
  'deleted',
  'deliver',
  'delivery',
  'deny',
  'diff',
  'dispatch',
  'done',
  'drop',
  'dropped',
  'event',
  'events',
  'exception',
  'failure',
  'filter',
  'flag',
  'group',
  'guide',
  'handle',
  'hub',
  'id',
  'label',
  'listen',
  'mail',
  'outcome',
  'owner',
  'pane',
  'password',
  'pending',
  'plugin',
  'poll',
  'prompt',
  'quarantine',
  'quarantined',
  'queue',
  'queued',
  'refused',
  'rejection',
  'report',
  'request',
  'response',
  'rule',
  'scope',
  'seen',
  'service',
  'session id',
  'settings',
  'stage',
  'status',
  'step',
  'task',
  'thread',
  'type',
  'unread',
  'updates',
  'watch',
  'worker',
]);

const pages = async (folder: string): Promise<string[]> =>
  (await readdir(join(docs, folder), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.mdx?$/.test(entry.name))
    .map((entry) => join(docs, folder, entry.name));

const read = (path: string) => readFile(path, 'utf8');
const shown = (path: string) => relative(root, path);

const entries = mentionables(
  await read(join(docs, 'reference/tools.md')),
  await read(join(docs, 'reference/cli.md')),
);
const avoided = avoidedWords(await read(join(root, 'GLOSSARY.md')));

const referencePages = ['tools', 'cli', 'configuration-file'].map((name) =>
  join(docs, 'reference', `${name}.md`),
);
const mentionPages = (await Promise.all(['learn', 'guides', 'start'].map(pages))).flat();
const everyPage = [...mentionPages, ...(await pages('reference')), join(docs, 'index.mdx')];

const problems = (
  await Promise.all([
    ...referencePages.map(async (path) => referenceEntryProblems(shown(path), await read(path))),
    ...mentionPages.map(async (path) => mentionProblems(shown(path), await read(path), entries)),
    ...everyPage.map(async (path) =>
      avoidedWordProblems(shown(path), await read(path), avoided, allowed),
    ),
  ])
).flat();

problems.forEach((problem) => {
  console.error(problem);
});
if (problems.length > 0) {
  process.exit(1);
}
console.log(
  `docs: ${referencePages.length} reference pages link to Learn, ${mentionPages.length} pages link every tool and command, and ${everyPage.length} pages avoid ${avoided.length - allowed.size} glossary words`,
);
