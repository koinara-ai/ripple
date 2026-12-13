import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigCommandHandler } from '@/configuration/infrastructure/cli/ConfigCommandHandler';

const home = {
  homeDirectory: '/home/ada',
  userSkillFolders: ['/home/ada/.agents/skills', '/home/ada/.claude/skills'],
};

describe('ripple config check', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-config-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('says that a valid file is valid', async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 1\n');

    const output = await new ConfigCommandHandler(home, '/usr/bin:/bin').check(path);

    expect(output).toEqual({ stdout: `${path} is valid.\n`, stderr: '' });
  });

  it('fails as the file it checks does', async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 1\n[[agent]]\nname = "Builder"\n');

    const checking = new ConfigCommandHandler(home, '/usr/bin:/bin').check(path);

    await expect(checking).rejects.toMatchObject({
      exitCode: 1,
      message: [
        `${path}:2: Missing key agent[0].harness.`,
        `${path}:2: Missing key agent[0].mcp_config.`,
        `${path}:3: agent[0].name must be 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".`,
      ].join('\n'),
    });
  });

  it('says a file listing two wake paths is valid, and names a repeated one', async () => {
    const valid = join(folder, 'valid.toml');
    const repeated = join(folder, 'repeated.toml');
    await writeFile(valid, 'version = 1\n[daemon]\nwake = ["herdr", "claude-code"]\n');
    await writeFile(repeated, 'version = 1\n[daemon]\nwake = ["herdr", "herdr"]\n');
    const handler = new ConfigCommandHandler(home, '/usr/bin:/bin');

    const output = await handler.check(valid);
    const checking = handler.check(repeated);

    expect(output).toEqual({ stdout: `${valid} is valid.\n`, stderr: '' });
    await expect(checking).rejects.toMatchObject({
      exitCode: 1,
      message: `${repeated}:3: daemon.wake must not repeat "herdr".`,
    });
  });
});
