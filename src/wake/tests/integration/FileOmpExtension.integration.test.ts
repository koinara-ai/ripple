import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileOmpExtension } from '@/wake/infrastructure/adapters/omp/FileOmpExtension';

describe('The OMP extension on disk', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-omp-extension-'));
  });

  afterEach(async () => {
    await chmod(join(folder, 'extensions'), 0o755).catch(() => undefined);
    await rm(folder, { recursive: true, force: true });
  });

  it('installs the extension in the folder, creating the folders it needs', async () => {
    await new FileOmpExtension('// extension\n').install(join(folder, 'agent'));

    expect(await readFile(join(folder, 'agent', 'extensions', 'ripple.ts'), 'utf8')).toBe(
      '// extension\n',
    );
  });

  it('replaces an older extension with a new file', async () => {
    await mkdir(join(folder, 'extensions'));
    await writeFile(join(folder, 'extensions', 'ripple.ts'), '// older\n');
    const older = (await stat(join(folder, 'extensions', 'ripple.ts'))).ino;

    await new FileOmpExtension('// extension\n').install(folder);

    expect(await readFile(join(folder, 'extensions', 'ripple.ts'), 'utf8')).toBe('// extension\n');
    expect((await stat(join(folder, 'extensions', 'ripple.ts'))).ino).not.toBe(older);
  });

  it('leaves the older extension whole, and no temporary file, when it cannot write', async () => {
    await mkdir(join(folder, 'extensions'));
    await writeFile(join(folder, 'extensions', 'ripple.ts'), '// older\n');
    await chmod(join(folder, 'extensions'), 0o555);

    const installing = new FileOmpExtension('// extension\n').install(folder);

    await expect(installing).rejects.toThrow();
    expect(await readdir(join(folder, 'extensions'))).toEqual(['ripple.ts']);
    expect(await readFile(join(folder, 'extensions', 'ripple.ts'), 'utf8')).toBe('// older\n');
  });

  describe("finds OMP's user agent folder", () => {
    const cases: [string, Record<string, string | undefined>, string][] = [
      ['under HOME by default', {}, '/home/ada/.omp/agent'],
      ['named by PI_CODING_AGENT_DIR', { PI_CODING_AGENT_DIR: '/srv/omp-agent' }, '/srv/omp-agent'],
      [
        'named by a relative PI_CODING_AGENT_DIR, resolved',
        { PI_CODING_AGENT_DIR: 'rel/agent' },
        join(process.cwd(), 'rel', 'agent'),
      ],
      [
        'under HOME when PI_CODING_AGENT_DIR is empty',
        { PI_CODING_AGENT_DIR: '' },
        '/home/ada/.omp/agent',
      ],
      [
        'under the PI_CONFIG_DIR folder',
        { PI_CONFIG_DIR: '.omp-work' },
        '/home/ada/.omp-work/agent',
      ],
      ['under .omp when PI_CONFIG_DIR is empty', { PI_CONFIG_DIR: '' }, '/home/ada/.omp/agent'],
      ['without following a named profile', { OMP_PROFILE: 'work' }, '/home/ada/.omp/agent'],
    ];
    for (const [name, environment, expected] of cases) {
      it(name, () => {
        expect(FileOmpExtension.agentFolder(environment, '/home/ada')).toBe(expected);
      });
    }
  });
});
