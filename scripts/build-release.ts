// Builds the release assets into dist/release: one archive per target, holding the binary,
// LICENSE, NOTICE and THIRD_PARTY_NOTICES.md, plus SKILL.md (ADR 0007) and SHA256SUMS over every other
// asset (ADR 0011).

import { copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';

type ReleaseTarget = {
  name: string;
  bunTarget: Bun.Build.CompileTarget;
  binaryName: 'ripple' | 'ripple.exe';
  archiveFormat: 'tar.gz' | 'zip';
};

const targets: ReleaseTarget[] = [
  {
    name: 'linux-x64',
    bunTarget: 'bun-linux-x64-baseline',
    binaryName: 'ripple',
    archiveFormat: 'tar.gz',
  },
  {
    name: 'linux-arm64',
    bunTarget: 'bun-linux-arm64',
    binaryName: 'ripple',
    archiveFormat: 'tar.gz',
  },
  {
    name: 'darwin-x64',
    bunTarget: 'bun-darwin-x64-baseline',
    binaryName: 'ripple',
    archiveFormat: 'tar.gz',
  },
  {
    name: 'darwin-arm64',
    bunTarget: 'bun-darwin-arm64',
    binaryName: 'ripple',
    archiveFormat: 'tar.gz',
  },
  {
    name: 'windows-x64',
    bunTarget: 'bun-windows-x64-baseline',
    binaryName: 'ripple.exe',
    archiveFormat: 'zip',
  },
  {
    name: 'windows-arm64',
    bunTarget: 'bun-windows-arm64',
    binaryName: 'ripple.exe',
    archiveFormat: 'zip',
  },
];

const root = join(import.meta.dir, '..');
const releaseDirectory = join(root, 'dist', 'release');
const stagingRoot = join(root, 'dist', 'staging');

const compileBinary = async (target: ReleaseTarget, staging: string) => {
  await $`bun build ${join(root, 'src', 'main.ts')} --compile --minify --sourcemap --no-compile-autoload-dotenv --no-compile-autoload-bunfig --target=${target.bunTarget} --outfile ${join(staging, target.binaryName)}`.quiet();
};

const stageBundledFiles = async (staging: string, bundledFiles: string[]) => {
  await Promise.all(bundledFiles.map((file) => copyFile(join(root, file), join(staging, file))));
};

const archiveStaging = async (target: ReleaseTarget, staging: string, contents: string[]) => {
  const archive = join(releaseDirectory, `ripple-${target.name}.${target.archiveFormat}`);
  if (target.archiveFormat === 'zip') {
    await $`zip -q -j ${archive} ${contents.map((file) => join(staging, file))}`;
    return;
  }
  await $`tar -czf ${archive} -C ${staging} ${contents}`;
};

const buildTarget = async (target: ReleaseTarget): Promise<string> => {
  const bundledFiles = ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'];
  const staging = join(stagingRoot, target.name);
  await mkdir(staging, { recursive: true });
  await compileBinary(target, staging);
  await stageBundledFiles(staging, bundledFiles);
  await archiveStaging(target, staging, [target.binaryName, ...bundledFiles]);
  return `ripple-${target.name}.${target.archiveFormat}`;
};

const computeSha256 = async (path: string): Promise<string> => {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(await Bun.file(path).arrayBuffer());
  return hasher.digest('hex');
};

const writeChecksums = async (assets: string[]) => {
  const lines = await Promise.all(
    assets
      .toSorted()
      .map(async (asset) => `${await computeSha256(join(releaseDirectory, asset))}  ${asset}`),
  );
  await Bun.write(join(releaseDirectory, 'SHA256SUMS'), `${lines.join('\n')}\n`);
};

await rm(releaseDirectory, { recursive: true, force: true });
await rm(stagingRoot, { recursive: true, force: true });
await mkdir(releaseDirectory, { recursive: true });
// One target at a time: each compile can download a Bun runtime and holds a 100 MB binary in memory.
const assets: string[] = [];
for (const target of targets) {
  assets.push(await buildTarget(target));
  console.log(`built ${target.name}`);
}
await copyFile(join(root, 'skills', 'ripple', 'SKILL.md'), join(releaseDirectory, 'SKILL.md'));
assets.push('SKILL.md');
await writeChecksums(assets);
console.log(`SHA256SUMS covers ${assets.length} assets`);
