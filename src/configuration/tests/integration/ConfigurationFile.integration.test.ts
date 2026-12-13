import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { ConfigurationFile } from '@/configuration/infrastructure/file/ConfigurationFile';
import { Maybe } from '@/shared/domain/Maybe';

const relativeFromHere = (path: string) => relative(process.cwd(), path);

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

    const configuration = await ConfigurationFile.read(path, home, '/usr/bin:/bin');

    expect(configuration.skillFolders).toEqual([join(folder, 'skills')]);
  });

  it('fails with one line per error, each with its line', async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 2\n[daemon]\nport = "x"\n');

    const reading = ConfigurationFile.read(path, home, '/usr/bin:/bin');

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: `${path}:1: version must be 1.\n${path}:3: daemon.port must be an integer.`,
    });
  });

  it('fails on a path it cannot read as a file', async () => {
    const reading = ConfigurationFile.read(folder, home, '/usr/bin:/bin');

    await expect(reading).rejects.toMatchObject({ exitCode: 1 });
    await expect(reading).rejects.toThrow(`Cannot read ${folder}: EISDIR`);
  });

  it('fails on a file that does not exist', async () => {
    const path = join(folder, 'ripple.toml');

    const reading = ConfigurationFile.read(path, home, '/usr/bin:/bin');

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: `There is no configuration file at ${path}. Write one, or name it with --config.`,
    });
  });

  describe('the run of a command hook', () => {
    const hookFile = (run: string) =>
      `version = 1\n[[hook]]\nname = "scan"\non = "send"\nrun = ["${run}", "--strict"]\n`;

    const program = async (path: string, mode = 0o755) => {
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, '#!/bin/sh\nexit 0\n');
      await chmod(path, mode);
    };

    const runOf = async (run: string, homeDirectory = home.homeDirectory, searchPath = '/bin') => {
      const path = join(folder, 'team', 'ripple.toml');
      await mkdir(join(folder, 'team'), { recursive: true });
      await writeFile(path, hookFile(run));
      const configuration = await ConfigurationFile.read(
        path,
        { ...home, homeDirectory },
        searchPath,
      );
      return configuration.hooks.chainOf('send').map((hook) => hook.toPrimitives().run);
    };

    it.each([
      [
        'an absolute path',
        (root: string) => join(root, 'team', 'hooks', 'scan'),
        'team/hooks/scan',
      ],
      ['a path from the file folder, not the caller', () => './hooks/scan', 'team/hooks/scan'],
      ['a path up from the file folder', () => '../shared/scan', 'shared/scan'],
    ])('runs %s by its absolute path', async (_case, runFor, program_) => {
      await program(join(folder, program_));

      const runs = await runOf(runFor(folder));

      expect(runs).toEqual([[join(folder, program_), '--strict']]);
    });

    it('runs a path from the home directory', async () => {
      const homeDirectory = join(folder, 'home');
      await program(join(homeDirectory, 'bin', 'scan'));

      const runs = await runOf('~/bin/scan', homeDirectory);

      expect(runs).toEqual([[join(homeDirectory, 'bin', 'scan'), '--strict']]);
    });

    it('runs a bare command found on the PATH given by its absolute path', async () => {
      const runs = await runOf('sh', home.homeDirectory, '/bin');

      expect(runs).toEqual([['/bin/sh', '--strict']]);
    });

    it('looks a bare command up on the absolute entries of the PATH only', async () => {
      const bin = join(folder, 'bin');
      await program(join(bin, 'ripple-scan'));
      const relative = relativeFromHere(bin);

      const found = await runOf('ripple-scan', home.homeDirectory, bin);
      const ignored = runOf('ripple-scan', home.homeDirectory, `${relative}:.`);

      expect(found).toEqual([[join(bin, 'ripple-scan'), '--strict']]);
      await expect(ignored).rejects.toThrow('hook[0].run names ripple-scan, which is not on PATH.');
    });

    it('reads the daemon settings of a file whose run names no program, checking none', async () => {
      const path = join(folder, 'team', 'ripple.toml');
      await mkdir(join(folder, 'team'), { recursive: true });
      await writeFile(
        path,
        [
          'version = 1',
          '[daemon]',
          'port = 7600',
          ...[
            ['scan', './hooks/missing'],
            ['lint', 'ripple-no-such-command'],
          ].flatMap(([name, run]) => [
            '[[hook]]',
            `name = "${name}"`,
            'on = "send"',
            `run = ["${run}"]`,
          ]),
        ].join('\n'),
      );

      const settings = await ConfigurationFile.readSettings(path, home);

      expect(settings.port).toEqual(Maybe.some(7600));
    });

    it.skipIf(process.getuid?.() === 0)('refuses a path in a folder it cannot read', async () => {
      const locked = join(folder, 'team', 'locked');
      await program(join(locked, 'scan'));
      await chmod(locked, 0o000);

      const reading = runOf('./locked/scan').finally(() => chmod(locked, 0o755));

      await expect(reading).rejects.toThrow(
        `hook[0].run names ${join(locked, 'scan')}, which cannot be read.`,
      );
    });

    it.each([
      [
        'a missing path',
        async () => {},
        './hooks/scan',
        (root: string) => `${join(root, 'team', 'hooks', 'scan')}, which does not exist`,
      ],
      [
        'a file without the execute bit',
        (root: string) => program(join(root, 'team', 'hooks', 'scan'), 0o644),
        './hooks/scan',
        (root: string) => `${join(root, 'team', 'hooks', 'scan')}, which is not executable`,
      ],
      [
        'a folder',
        (root: string) => mkdir(join(root, 'team', 'hooks'), { recursive: true }),
        './hooks',
        (root: string) => `${join(root, 'team', 'hooks')}, which is a folder, not a program`,
      ],
      [
        'a path through a file',
        (root: string) => program(join(root, 'team', 'hooks')),
        './hooks/scan',
        (root: string) => `${join(root, 'team', 'hooks', 'scan')}, which does not exist`,
      ],
      [
        'a bare command not on PATH',
        async () => {},
        'ripple-no-such-command',
        () => 'ripple-no-such-command, which is not on PATH',
      ],
    ])('refuses %s at the line of run', async (_case, arrange, run, named) => {
      await arrange(folder);

      const reading = runOf(run);

      await expect(reading).rejects.toMatchObject({
        exitCode: 1,
        message: `${join(folder, 'team', 'ripple.toml')}:5: hook[0].run names ${named(folder)}.`,
      });
    });
  });
});
