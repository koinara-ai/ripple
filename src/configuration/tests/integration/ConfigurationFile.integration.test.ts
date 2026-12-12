import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigurationFile } from '@/configuration/infrastructure/file/ConfigurationFile';

const home = {
  homeDirectory: '/home/ada',
  userSkillFolders: ['/home/ada/.agents/skills', '/home/ada/.claude/skills'],
};

describe('The configuration file on disk', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-config-file-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it("resolves paths against the file's own folder", async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 1\n[skill]\ninstall = ["skills"]\n');

    const configuration = await ConfigurationFile.read(path, home);

    expect(configuration.skillFolders).toEqual([join(folder, 'skills')]);
  });

  it('fails with one line per error, each with its line', async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 2\n[daemon]\nport = "x"\n');

    const reading = ConfigurationFile.read(path, home);

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: `${path}:1: version must be 1.\n${path}:3: daemon.port must be an integer.`,
    });
  });

  it('fails on a path it cannot read as a file', async () => {
    const reading = ConfigurationFile.read(folder, home);

    await expect(reading).rejects.toMatchObject({ exitCode: 1 });
    await expect(reading).rejects.toThrow(`Cannot read ${folder}: EISDIR`);
  });

  it('fails on a file that does not exist', async () => {
    const path = join(folder, 'ripple.toml');

    const reading = ConfigurationFile.read(path, home);

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: `There is no configuration file at ${path}. Write one, or name it with --config.`,
    });
  });
});
