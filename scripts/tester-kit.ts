// Builds the tester kit (issue #96): what a person outside the repository needs to try Ripple from
// files alone, with no access to the repository, the docs site or the releases.
//   bun run tester-kit [tag] [os-arch ...]   (default: the latest release, every platform;
//   for example `bun run tester-kit v0.1.0 darwin-arm64`; needs `gh` signed in to the repository)
// Output: dist/tester-kit/ripple-<version>-tester-kit.zip holding README.md, INSTALL-PROMPT.md,
// GUIDE.md (the docs site's pages, offline), FEEDBACK.md and release/ (the release's assets).
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { buildOfflineGuide } from './offline-guide';

const root = join(import.meta.dir, '..');
const repository = 'ivanzamarro/ripple';
const docs = join(root, 'website', 'src', 'content', 'docs');
const templates = join(import.meta.dir, 'tester-kit');

// The pages a tester needs, in reading order.
const guidePages = [
  'start/introduction',
  'start/quick-start',
  'learn/agents-and-addresses',
  'guides/connect-a-harness',
  'guides/install-the-agent-skill',
  'guides/keep-the-daemon-running',
  'reference/tools',
  'reference/cli',
];

const archives = [
  'ripple-darwin-arm64.tar.gz',
  'ripple-darwin-x64.tar.gz',
  'ripple-linux-arm64.tar.gz',
  'ripple-linux-x64.tar.gz',
  'ripple-windows-arm64.zip',
  'ripple-windows-x64.zip',
];

const [requestedTag, ...platforms] = process.argv.slice(2);
const tag =
  requestedTag ??
  (await $`gh release view -R ${repository} --json tagName -q .tagName`.text()).trim();
const wanted =
  platforms.length === 0
    ? archives
    : archives.filter((archive) =>
        platforms.some((platform) => archive.startsWith(`ripple-${platform}.`)),
      );
if (wanted.length === 0) {
  console.error(`no archive matches ${platforms.join(', ')}: use os-arch, such as darwin-arm64`);
  process.exit(2);
}
const version = tag.replace(/^v/, '');
const name = `ripple-${version}-tester-kit`;
const output = join(root, 'dist', 'tester-kit');
const kit = join(output, name);

await rm(kit, { recursive: true, force: true });
await mkdir(join(kit, 'release'), { recursive: true });
const patterns = [...wanted, 'SHA256SUMS', 'SKILL.md'].flatMap((file) => ['--pattern', file]);
await $`gh release download ${tag} -R ${repository} --dir ${join(kit, 'release')} ${patterns}`.quiet();

const fill = async (template: string) =>
  (await readFile(join(templates, template), 'utf8')).replaceAll('{{version}}', version);
for (const file of ['README.md', 'INSTALL-PROMPT.md', 'FEEDBACK.md']) {
  await writeFile(join(kit, file), await fill(file));
}
const pages = await Promise.all(
  guidePages.map(async (slug) => ({
    slug,
    markdown: await readFile(join(docs, `${slug}.md`), 'utf8'),
  })),
);
// The site's pages download from GitHub; a tester has the files in the kit instead.
const kitNote =
  '> **In this kit:** the binaries are in `release/`, and `INSTALL-PROMPT.md` replaces the download in the quick start and its prompt, which fetch from GitHub.\n';
const guide = buildOfflineGuide(`Ripple ${version}: offline guide`, pages).replace(
  '\n\n',
  `\n\n${kitNote}\n`,
);
await writeFile(join(kit, 'GUIDE.md'), guide);

// The kit checks itself before it is zipped.
const problems: string[] = [];
const released = await readdir(join(kit, 'release'));
for (const file of [...wanted, 'SHA256SUMS', 'SKILL.md']) {
  if (!released.includes(file)) {
    problems.push(`release/${file} is missing`);
  }
}
const checksums = await $`shasum -a 256 --ignore-missing -c SHA256SUMS`
  .cwd(join(kit, 'release'))
  .nothrow()
  .quiet();
if (checksums.exitCode !== 0) {
  problems.push(`SHA256SUMS does not match:\n${checksums.stdout}`);
}
if (/\]\(\/ripple\//.test(guide)) {
  problems.push('GUIDE.md still links to the docs site');
}
if (problems.length > 0) {
  console.error(`tester kit not built:\n${problems.join('\n')}`);
  process.exit(1);
}

await rm(join(output, `${name}.zip`), { force: true });
await $`zip -qr ${`${name}.zip`} ${name}`.cwd(output);
console.log(`tester kit: ${join('dist', 'tester-kit', `${name}.zip`)}`);
