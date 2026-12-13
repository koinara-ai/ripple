import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileOmpExtension } from '@/wake/infrastructure/adapters/omp/FileOmpExtension';
import { WakeCommandHandler } from '@/wake/infrastructure/cli/WakeCommandHandler';

describe('The wake command handler', () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ripple-wake-handler-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("installs into OMP's agent folder when no folder is given", async () => {
    const handler = new WakeCommandHandler(
      '1.2.3',
      home,
      {},
      new FileOmpExtension('// extension\n'),
    );

    const output = await handler.installOmp([]);

    const path = join(home, '.omp', 'agent', 'extensions', 'ripple.ts');
    expect(output).toEqual({
      stdout: `Installed the ripple OMP extension 1.2.3 at ${path}\n`,
      stderr: '',
    });
    expect(await readFile(path, 'utf8')).toBe('// extension\n');
  });

  it('installs into the folder its environment names for OMP', async () => {
    const agentFolder = join(home, 'elsewhere');
    const handler = new WakeCommandHandler(
      '1.2.3',
      home,
      { PI_CODING_AGENT_DIR: agentFolder },
      new FileOmpExtension('// extension\n'),
    );

    await handler.installOmp([]);

    expect(await readFile(join(agentFolder, 'extensions', 'ripple.ts'), 'utf8')).toBe(
      '// extension\n',
    );
  });

  it('installs only into the folders given', async () => {
    const folders = [join(home, 'a'), join(home, 'b')];
    const handler = new WakeCommandHandler('1.2.3', home, {}, new FileOmpExtension('// e\n'));

    const output = await handler.installOmp(folders);

    expect(output.stdout.split('\n').filter(Boolean)).toHaveLength(2);
    expect(await readFile(join(home, 'b', 'extensions', 'ripple.ts'), 'utf8')).toBe('// e\n');
    expect(
      await readFile(join(home, '.omp', 'agent', 'extensions', 'ripple.ts'), 'utf8').catch(
        () => 'absent',
      ),
    ).toBe('absent');
  });
});
