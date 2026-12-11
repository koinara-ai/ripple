// Builds the release assets into dist/release: one archive per target, holding the binary,
// LICENSE and THIRD_PARTY_NOTICES.md, plus SHA256SUMS over every asset (ADR 0011).

import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';

type ReleaseTarget = {
  os: 'linux' | 'darwin' | 'windows';
  arch: 'x64' | 'arm64';
  bunTarget: string;
};

const targets: ReleaseTarget[] = [
  { os: 'linux', arch: 'x64', bunTarget: 'bun-linux-x64-baseline' },
  { os: 'linux', arch: 'arm64', bunTarget: 'bun-linux-arm64' },
  { os: 'darwin', arch: 'x64', bunTarget: 'bun-darwin-x64-baseline' },
  { os: 'darwin', arch: 'arm64', bunTarget: 'bun-darwin-arm64' },
  { os: 'windows', arch: 'x64', bunTarget: 'bun-windows-x64-baseline' },
  { os: 'windows', arch: 'arm64', bunTarget: 'bun-windows-arm64' },
];

const root = join(import.meta.dir, '..');
const releaseDir = join(root, 'dist', 'release');
const stagingRoot = join(root, 'dist', 'staging');
const bundledFiles = ['LICENSE', 'THIRD_PARTY_NOTICES.md'];

const assetName = ({ os, arch }: ReleaseTarget): string =>
  `ripple-${os}-${arch}${os === 'windows' ? '.zip' : '.tar.gz'}`;

const buildTarget = async (target: ReleaseTarget): Promise<string> => {
  const staging = join(stagingRoot, `${target.os}-${target.arch}`);
  const binaryName = target.os === 'windows' ? 'ripple.exe' : 'ripple';
  await mkdir(staging, { recursive: true });
  await $`bun build ${join(root, 'src', 'main.ts')} --compile --minify --sourcemap --no-compile-autoload-dotenv --no-compile-autoload-bunfig --target=${target.bunTarget} --outfile ${join(staging, binaryName)}`.quiet();
  await rm(join(staging, `${binaryName}.map`), { force: true });
  await Promise.all(bundledFiles.map((file) => copyFile(join(root, file), join(staging, file))));
  const asset = assetName(target);
  const archive = join(releaseDir, asset);
  const contents = [binaryName, ...bundledFiles];
  if (target.os === 'windows') {
    await $`zip -q -j ${archive} ${contents.map((file) => join(staging, file))}`;
    return asset;
  }
  await $`tar -czf ${archive} -C ${staging} ${contents}`;
  return asset;
};

const sha256 = async (path: string): Promise<string> => {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(await Bun.file(path).arrayBuffer());
  return hasher.digest('hex');
};

const writeChecksums = async () => {
  const assets = (await readdir(releaseDir)).filter((file) => file !== 'SHA256SUMS').sort();
  const lines = await Promise.all(
    assets.map(async (asset) => `${await sha256(join(releaseDir, asset))}  ${asset}`),
  );
  await Bun.write(join(releaseDir, 'SHA256SUMS'), `${lines.join('\n')}\n`);
  return assets;
};

await rm(join(root, 'dist', 'release'), { recursive: true, force: true });
await rm(stagingRoot, { recursive: true, force: true });
await mkdir(releaseDir, { recursive: true });
for (const target of targets) {
  console.log(`built ${await buildTarget(target)}`);
}
const assets = await writeChecksums();
console.log(`SHA256SUMS covers ${assets.length} assets`);
