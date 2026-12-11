import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import { FileHarnessConfigurations } from '@/configuration/infrastructure/adapters/FileHarnessConfigurations';

const mcpUrl = 'http://127.0.0.1:7475/mcp';

// What the folder holds, link targets and modes included, to show that a refusal changed nothing.
// It descends only into real folders, never through a link.
const snapshotOf = async (folder: string, prefix = ''): Promise<string[]> => {
  const entries = await readdir(join(folder, prefix), { withFileTypes: true });
  const lines = await Promise.all(
    entries.map(async (entry) => {
      const relative = join(prefix, entry.name);
      const path = join(folder, relative);
      const info = await lstat(path);
      const target = info.isSymbolicLink() ? ` -> ${await readlink(path)}` : '';
      const line = `${relative} ${(info.mode & 0o777).toString(8)}${target}`;
      return entry.isDirectory() ? [line, ...(await snapshotOf(folder, relative))] : [line];
    }),
  );
  return lines.flat().toSorted();
};

// Each layout builds a harness configuration in `folder` and returns the path an agent declares.
type Layout = (folder: string) => Promise<string>;

const writtenLayouts: [string, Layout][] = [
  [
    'a relative target',
    async (folder) => {
      await symlink('target.json', join(folder, 'link.json'));
      return join(folder, 'link.json');
    },
  ],
  [
    'a relative target climbing with .. through a linked folder',
    async (folder) => {
      await mkdir(join(folder, 'src', 'team', 'app'), { recursive: true });
      await mkdir(join(folder, 'src', 'team', 'common'));
      await mkdir(join(folder, 'work'));
      await symlink(join(folder, 'src', 'team', 'app'), join(folder, 'work', 'app'));
      await symlink('../common/mcp.json', join(folder, 'src', 'team', 'app', '.mcp.json'));
      return join(folder, 'work', 'app', '.mcp.json');
    },
  ],
  [
    'an absolute target',
    async (folder) => {
      await symlink(join(folder, 'target.json'), join(folder, 'link.json'));
      return join(folder, 'link.json');
    },
  ],
  [
    'an absolute target climbing with .. through a linked folder',
    async (folder) => {
      await mkdir(join(folder, 'real'));
      await mkdir(join(folder, 'elsewhere', 'deep'), { recursive: true });
      await mkdir(join(folder, 'home'));
      await symlink(join(folder, 'elsewhere', 'deep'), join(folder, 'real', 'sub'));
      await symlink(`${folder}/real/sub/../config.json`, join(folder, 'home', '.mcp.json'));
      return join(folder, 'home', '.mcp.json');
    },
  ],
  ['a missing folder to create', async (folder) => join(folder, 'new', 'deep', '.mcp.json')],
  [
    'a chain of two links',
    async (folder) => {
      await symlink('b.json', join(folder, 'a.json'));
      await symlink('c.json', join(folder, 'b.json'));
      return join(folder, 'a.json');
    },
  ],
];

const backslashLayouts: [string, Layout][] = [
  [
    'a name holding a backslash',
    async (folder) => {
      await writeFile(join(folder, 'my\\config.json'), '{}');
      return join(folder, 'my\\config.json');
    },
  ],
  [
    'a link whose target name ends in a backslash',
    async (folder) => {
      await symlink('x.json\\', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
  ],
  [
    'a link whose target name holds a backslash',
    async (folder) => {
      await symlink('x\\y.json', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
  ],
];

const folderReason = 'it leads to a folder';
const dotsReason = 'it leads through . or .. under a folder that does not exist';
const danglingReason = 'it leads through a symbolic link to nothing';

// A refused layout, with the reason the configuration is unreadable for.
const refusedLayouts: [string, Layout, string | ReturnType<typeof expect.stringMatching>][] = [
  [
    'a . under a missing folder',
    async (folder) => {
      await symlink('missing/./x.json', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    dotsReason,
  ],
  [
    'a .. under a missing folder',
    async (folder) => {
      await symlink('missing/../x.json', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    dotsReason,
  ],
  [
    'a target that is only .. under a missing folder',
    async (folder) => {
      await symlink('missing/..', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    folderReason,
  ],
  [
    'a target that is only . under a missing folder',
    async (folder) => {
      await symlink('missing/.', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    folderReason,
  ],
  [
    'a target that is . in an existing folder',
    async (folder) => {
      await mkdir(join(folder, 'dir'));
      await symlink('dir/.', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    folderReason,
  ],
  [
    'a declared path ending in a separator',
    async (folder) => `${join(folder, 'x.json')}/`,
    folderReason,
  ],
  [
    'a link target ending in a separator',
    async (folder) => {
      await symlink('other.json/', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    folderReason,
  ],
  [
    'a link target ending in a separator, to another link',
    async (folder) => {
      await symlink('b/', join(folder, 'a.json'));
      await symlink('c.json', join(folder, 'b'));
      return join(folder, 'a.json');
    },
    folderReason,
  ],
  [
    'a .. climbing above a read-only folder from a missing one',
    async (folder) => {
      await mkdir(join(folder, 'ro', 'w'), { recursive: true });
      await chmod(join(folder, 'ro'), 0o555);
      await symlink('ro/w/m/../../x.json', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    dotsReason,
  ],
  [
    'a doubled separator after a link to nothing',
    async (folder) => {
      await symlink(join(folder, 'nowhere', 'deeper'), join(folder, 'dl'));
      await symlink('dl//x.json', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    danglingReason,
  ],
  [
    'a tripled separator after a link to nothing',
    async (folder) => {
      await symlink(join(folder, 'nowhere', 'deeper'), join(folder, 'dl'));
      await symlink('dl///x.json', join(folder, 'a.json'));
      return join(folder, 'a.json');
    },
    danglingReason,
  ],
  [
    'more links in one lookup than the kernel follows, through a folder link',
    async (folder) => {
      // m -> . is a folder link, so each of the 22 last-part links passes two links: about 45
      // in one lookup, more than macOS (32) or Linux (40) follows, though each hop is fine.
      await symlink('.', join(folder, 'm'));
      await Promise.all(
        Array.from({ length: 22 }, (_, hop) => symlink(`m/l${hop + 1}`, join(folder, `l${hop}`))),
      );
      await symlink('final.json', join(folder, 'l22'));
      return join(folder, 'l0');
    },
    expect.stringMatching(/^ELOOP/),
  ],
];

// The links of a folder, each with its target.
const linksOf = async (folder: string) =>
  (await snapshotOf(folder)).filter((line) => line.includes(' -> '));

// Settles a write, so that a test never leaves one running after its folder is removed.
const settledWrite = (configurations: FileHarnessConfigurations, path: string) =>
  configurations.write(agentAt(path), 'rpl_a').then(
    () => 'written',
    (error: Error) => error.message,
  );

const agentAt = (path: string): DeclaredAgent => ({
  name: 'coordinator',
  harness: 'claude-code',
  harnessConfiguration: path,
});

describe('Where a harness configuration is written', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), 'ripple-paths-')));
  });

  afterEach(async () => {
    await chmod(join(folder, 'ro'), 0o700).catch(() => undefined);
    await rm(folder, { recursive: true, force: true });
  });

  const writesWhereTheHarnessReads = async (build: Layout) => {
    const declared = await build(folder);
    const configurations = new FileHarnessConfigurations(mcpUrl);
    const linksBefore = await linksOf(folder);

    const found = await configurations.inspect(agentAt(declared));
    const writing = await settledWrite(configurations, declared);

    const read = JSON.parse(await readFile(declared, 'utf8'));
    expect(writing).toBe('written');
    expect(read.mcpServers.ripple.headers.Authorization).toBe('Bearer rpl_a');
    expect(found).toMatchObject({
      kind: 'readable',
      writable: true,
      realPath: await realpath(declared),
    });
    expect(await linksOf(folder)).toEqual(linksBefore);
  };

  for (const [layout, build] of writtenLayouts) {
    it(`writes the token where the harness will read it, through ${layout}`, () =>
      writesWhereTheHarnessReads(build));
  }

  // On macOS and Linux a backslash is an ordinary character of a name, never a separator.
  for (const [layout, build] of backslashLayouts) {
    it.skipIf(process.platform === 'win32')(
      `writes the token where the harness will read it, through ${layout}`,
      () => writesWhereTheHarnessReads(build),
    );
  }

  for (const [layout, build, reason] of refusedLayouts) {
    it(`refuses ${layout}, changing nothing`, async () => {
      const declared = await build(folder);
      const configurations = new FileHarnessConfigurations(mcpUrl);
      const before = await snapshotOf(folder);

      const state = await configurations.inspect(agentAt(declared));
      const writing = await settledWrite(configurations, declared);

      expect(state).toEqual({ kind: 'unreadable', reason });
      expect(writing).toEqual(reason);
      expect(await snapshotOf(folder)).toEqual(before);
    });
  }

  it("refuses a doubled separator after a link to a missing folder, though that folder's path is free", async () => {
    await symlink(join(folder, 'shared'), join(folder, 'dl'));
    await symlink('dl//mcp.json', join(folder, 'b.json'));
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const states = await Promise.all([
      configurations.inspect(agentAt(join(folder, 'shared', 'mcp.json'))),
      configurations.inspect(agentAt(join(folder, 'b.json'))),
    ]);

    expect(states).toEqual([
      expect.objectContaining({ kind: 'readable', realPath: join(folder, 'shared', 'mcp.json') }),
      { kind: 'unreadable', reason: danglingReason },
    ]);
  });

  it('finds a .. climbing above a read-only folder from an existing one unwritable', async () => {
    await mkdir(join(folder, 'ro', 'w'), { recursive: true });
    await chmod(join(folder, 'ro'), 0o555);
    await symlink('ro/w/../x.json', join(folder, 'a.json'));

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentAt(join(folder, 'a.json')),
    );

    expect(state).toMatchObject({
      kind: 'readable',
      writable: false,
      realPath: join(folder, 'ro', 'x.json'),
    });
  });
});
