import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { Harness } from '@/configuration/domain/value-objects/Harness';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';
import { FileHarnessConfigurations } from '@/configuration/infrastructure/adapters/FileHarnessConfigurations';
import { FakeWakeEntries } from '@/configuration/tests/fakes/FakeWakeEntries';
import { Maybe } from '@/shared/domain/Maybe';

const mcpUrl = 'http://127.0.0.1:7475/mcp';

// Wake kinds shaped as Herdr's and Claude Code's, whose real additions the wake module pins.
const herdrLike = new FakeWakeEntries(() => ({
  headersFromEnvironment: {
    'Ripple-Herdr-Pane': 'HERDR_PANE_ID',
    'Ripple-Herdr-Socket': 'HERDR_SOCKET_PATH',
  },
}));
const helperLike = new FakeWakeEntries((harness) => ({
  keys:
    harness === 'claude-code'
      ? {
          headersHelper:
            'printf \'{"Ripple-Claude-Code-Socket":"%s"}\' "$CLAUDE_CODE_MESSAGING_SOCKET"',
        }
      : {},
}));

describe('The harness configurations on disk', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), 'ripple-harness-')));
  });

  afterEach(async () => {
    await chmod(join(folder, 'locked'), 0o700).catch(() => undefined);
    await rm(folder, { recursive: true, force: true });
  });

  const agentIn = (harness: Harness, file: string): DeclaredAgent => ({
    name: 'coordinator',
    harness,
    harnessConfiguration: join(folder, file),
  });

  const readableAt = (
    file: string,
    token: Maybe<string>,
    current: boolean,
    writable = true,
  ): HarnessConfigurationState => ({
    kind: 'readable',
    token,
    current,
    writable,
    realPath: join(folder, file),
  });

  const readJson = async (file: string) => JSON.parse(await readFile(join(folder, file), 'utf8'));

  it('writes a Claude Code configuration that only its user can read', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);

    await configurations.write(agentIn('claude-code', 'coordinator.mcp.json'), 'rpl_token');

    expect(await readJson('coordinator.mcp.json')).toEqual({
      mcpServers: {
        ripple: { type: 'http', url: mcpUrl, headers: { Authorization: 'Bearer rpl_token' } },
      },
    });
    expect((await stat(join(folder, 'coordinator.mcp.json'))).mode & 0o777).toBe(0o600);
  });

  it("writes an OMP configuration in Claude Code's format, only its user can read", async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);

    await configurations.write(agentIn('omp', '.omp/mcp.json'), 'rpl_token');

    expect(await readJson('.omp/mcp.json')).toEqual({
      mcpServers: {
        ripple: { type: 'http', url: mcpUrl, headers: { Authorization: 'Bearer rpl_token' } },
      },
    });
    expect((await stat(join(folder, '.omp', 'mcp.json'))).mode & 0o777).toBe(0o600);
  });

  it('writes a plugin agent the token alone, in a file only its user can read', async () => {
    await new FileHarnessConfigurations(mcpUrl, [herdrLike, helperLike]).write(
      agentIn('plugin', 'coordinator.token'),
      'rpl_token',
    );

    expect(await readFile(join(folder, 'coordinator.token'), 'utf8')).toBe('rpl_token\n');
    expect((await stat(join(folder, 'coordinator.token'))).mode & 0o777).toBe(0o600);
  });

  it('reads the token of a plugin agent, current only while its file is private', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);
    const agent = agentIn('plugin', 'coordinator.token');
    await writeFile(join(folder, 'coordinator.token'), 'rpl_token\n', { mode: 0o600 });

    const private_ = await configurations.inspect(agent);
    await chmod(join(folder, 'coordinator.token'), 0o644);
    const shared = await configurations.inspect(agent);

    expect(private_).toEqual(readableAt('coordinator.token', Maybe.some('rpl_token'), true));
    expect(shared).toEqual(readableAt('coordinator.token', Maybe.some('rpl_token'), false));
  });

  it.each([
    ['a missing file', undefined],
    ['an empty file', '\n'],
  ])('finds no token of a plugin agent in %s', async (_, content) => {
    if (content !== undefined) {
      await writeFile(join(folder, 'coordinator.token'), content, { mode: 0o600 });
    }

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentIn('plugin', 'coordinator.token'),
    );

    expect(state).toEqual(readableAt('coordinator.token', Maybe.none(), false));
  });

  it('writes an OpenCode configuration', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);

    await configurations.write(agentIn('opencode', 'opencode.json'), 'rpl_token');

    expect(await readJson('opencode.json')).toEqual({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          ripple: { type: 'remote', url: mcpUrl, headers: { Authorization: 'Bearer rpl_token' } },
        },
      },
    });
  });

  it('keeps every other key and server of an existing file', async () => {
    const existing = {
      $schema: 'https://opencode.ai/config.json',
      model: 'github-copilot/claude-sonnet-5.5',
      mcp: { servers: { docs: { type: 'remote', url: 'https://docs.example/mcp' } } },
    };
    await writeFile(join(folder, 'opencode.json'), JSON.stringify(existing));

    await new FileHarnessConfigurations(mcpUrl).write(
      agentIn('opencode', 'opencode.json'),
      'rpl_token',
    );

    expect(await readJson('opencode.json')).toEqual({
      ...existing,
      mcp: {
        servers: {
          docs: { type: 'remote', url: 'https://docs.example/mcp' },
          ripple: { type: 'remote', url: mcpUrl, headers: { Authorization: 'Bearer rpl_token' } },
        },
      },
    });
  });

  it('makes an existing file private when it writes it', async () => {
    await writeFile(join(folder, '.mcp.json'), '{}', { mode: 0o644 });

    await new FileHarnessConfigurations(mcpUrl).write(
      agentIn('claude-code', '.mcp.json'),
      'rpl_token',
    );

    expect((await stat(join(folder, '.mcp.json'))).mode & 0o777).toBe(0o600);
  });

  it('creates missing folders that only its user can open', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);

    await configurations.write(agentIn('claude-code', '.ripple/team/coordinator.json'), 'rpl_t');

    expect((await stat(join(folder, '.ripple'))).mode & 0o777).toBe(0o700);
    expect((await stat(join(folder, '.ripple', 'team'))).mode & 0o777).toBe(0o700);
    expect(await readJson('.ripple/team/coordinator.json')).toMatchObject({
      mcpServers: { ripple: { url: mcpUrl } },
    });
  });

  it('refuses to write through a file planted at its temporary path', async () => {
    const path = join(folder, '.mcp.json');
    await writeFile(path, '{}');
    await writeFile(join(folder, 'elsewhere'), '');
    await symlink(join(folder, 'elsewhere'), `${path}.planted.tmp`);
    const configurations = new FileHarnessConfigurations(
      mcpUrl,
      [],
      process.platform,
      (target) => `${target}.planted.tmp`,
    );

    const writing = configurations.write(agentIn('claude-code', '.mcp.json'), 'rpl_a');

    await expect(writing).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(join(folder, 'elsewhere'), 'utf8')).toBe('');
    expect(await readFile(path, 'utf8')).toBe('{}');
    expect((await lstat(`${path}.planted.tmp`)).isSymbolicLink()).toBe(true);
  });

  it("keeps a linked configuration's link and makes the file it leads to private", async () => {
    await writeFile(join(folder, 'shared.json'), '{}', { mode: 0o644 });
    await symlink(join(folder, 'shared.json'), join(folder, '.mcp.json'));

    await new FileHarnessConfigurations(mcpUrl).write(agentIn('claude-code', '.mcp.json'), 'rpl_a');

    expect((await lstat(join(folder, '.mcp.json'))).isSymbolicLink()).toBe(true);
    expect((await stat(join(folder, 'shared.json'))).mode & 0o777).toBe(0o600);
    expect(await readJson('shared.json')).toMatchObject({
      mcpServers: { ripple: { headers: { Authorization: 'Bearer rpl_a' } } },
    });
  });

  it('leaves the file as it was, and no temporary file, when it cannot write', async () => {
    await mkdir(join(folder, 'locked'));
    await writeFile(join(folder, 'locked', '.mcp.json'), '{}');
    await chmod(join(folder, 'locked'), 0o500);
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const writing = configurations.write(agentIn('claude-code', 'locked/.mcp.json'), 'rpl_a');

    await expect(writing).rejects.toThrow();
    expect(await readFile(join(folder, 'locked', '.mcp.json'), 'utf8')).toBe('{}');
    expect(await readdir(join(folder, 'locked'))).toEqual(['.mcp.json']);
  });

  it('finds no token and nothing current in a missing file', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const state = await configurations.inspect(agentIn('claude-code', 'missing.json'));

    expect(state).toEqual(readableAt('missing.json', Maybe.none(), false));
  });

  it('finds the token of a configuration it wrote, and finds it current', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);
    const agent = agentIn('opencode', 'opencode.json');
    await configurations.write(agent, 'rpl_token');

    const state = await configurations.inspect(agent);

    expect(state).toEqual(readableAt('opencode.json', Maybe.some('rpl_token'), true));
  });

  it('finds an entry with another URL outdated, keeping its token', async () => {
    const agent = agentIn('claude-code', '.mcp.json');
    await new FileHarnessConfigurations('http://127.0.0.1:7480/mcp').write(agent, 'rpl_token');

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(agent);

    expect(state).toEqual(readableAt('.mcp.json', Maybe.some('rpl_token'), false));
  });

  it('finds a file that other users can read outdated', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl);
    const agent = agentIn('claude-code', '.mcp.json');
    await configurations.write(agent, 'rpl_token');
    await chmod(join(folder, '.mcp.json'), 0o644);

    const state = await configurations.inspect(agent);

    expect(state).toEqual(readableAt('.mcp.json', Maybe.some('rpl_token'), false));
  });

  it('trusts the privacy of a file on Windows, which has no mode bits', async () => {
    const agent = agentIn('claude-code', '.mcp.json');
    await new FileHarnessConfigurations(mcpUrl).write(agent, 'rpl_token');
    await chmod(join(folder, '.mcp.json'), 0o644);

    const state = await new FileHarnessConfigurations(mcpUrl, [], 'win32').inspect(agent);

    expect(state).toEqual(readableAt('.mcp.json', Maybe.some('rpl_token'), true));
  });

  it('finds a configuration it wrote with the Herdr headers current', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [herdrLike]);
    const agents = [agentIn('claude-code', '.mcp.json'), agentIn('opencode', 'opencode.json')];
    await Promise.all(agents.map((agent) => configurations.write(agent, 'rpl_token')));

    const states = await Promise.all(agents.map((agent) => configurations.inspect(agent)));

    expect(states).toEqual([
      readableAt('.mcp.json', Maybe.some('rpl_token'), true),
      readableAt('opencode.json', Maybe.some('rpl_token'), true),
    ]);
  });

  it('finds an entry without the Herdr headers outdated when the daemon wakes through Herdr', async () => {
    const agent = agentIn('opencode', 'opencode.json');
    await new FileHarnessConfigurations(mcpUrl).write(agent, 'rpl_token');

    const state = await new FileHarnessConfigurations(mcpUrl, [herdrLike]).inspect(agent);

    expect(state).toEqual(readableAt('opencode.json', Maybe.some('rpl_token'), false));
  });

  it('finds a Claude Code configuration it wrote with the inbox socket helper current', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [helperLike]);
    const agent = agentIn('claude-code', '.mcp.json');
    await configurations.write(agent, 'rpl_token');

    const state = await configurations.inspect(agent);

    expect(state).toEqual(readableAt('.mcp.json', Maybe.some('rpl_token'), true));
  });

  it('finds a Claude Code entry without the inbox socket helper outdated when the daemon wakes through Claude Code', async () => {
    const agent = agentIn('claude-code', '.mcp.json');
    await new FileHarnessConfigurations(mcpUrl).write(agent, 'rpl_token');

    const state = await new FileHarnessConfigurations(mcpUrl, [helperLike]).inspect(agent);

    expect(state).toEqual(readableAt('.mcp.json', Maybe.some('rpl_token'), false));
  });

  it('finds no token in a file without a ripple entry', async () => {
    await writeFile(join(folder, '.mcp.json'), '{ "mcpServers": { "docs": { "type": "http" } } }');

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentIn('claude-code', '.mcp.json'),
    );

    expect(state).toEqual(readableAt('.mcp.json', Maybe.none(), false));
  });

  it('gives the real file behind a linked folder, even before the file exists', async () => {
    await mkdir(join(folder, 'real'));
    await symlink(join(folder, 'real'), join(folder, 'linked'));
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const state = await configurations.inspect(agentIn('claude-code', 'linked/team/.mcp.json'));

    expect(state).toEqual(readableAt('real/team/.mcp.json', Maybe.none(), false));
  });

  // team/.mcp.json -> shared.json, a target relative to the link's own folder.
  const relativeLink = async () => {
    await mkdir(join(folder, 'team'));
    await writeFile(join(folder, 'team', 'shared.json'), '{}', { mode: 0o644 });
    await symlink('shared.json', join(folder, 'team', '.mcp.json'));
    return agentIn('claude-code', 'team/.mcp.json');
  };

  // work/app is a link to src/team/app, whose .mcp.json -> ../common/mcp.json climbs from there.
  const climbingLink = async () => {
    await mkdir(join(folder, 'src', 'team', 'app'), { recursive: true });
    await mkdir(join(folder, 'src', 'team', 'common'));
    await mkdir(join(folder, 'work'));
    await symlink(join(folder, 'src', 'team', 'app'), join(folder, 'work', 'app'));
    await symlink('../common/mcp.json', join(folder, 'src', 'team', 'app', '.mcp.json'));
    return agentIn('claude-code', 'work/app/.mcp.json');
  };

  it('finds the real file behind a relative link', async () => {
    const agent = await relativeLink();

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(agent);

    expect(state).toEqual(readableAt('team/shared.json', Maybe.none(), false));
  });

  it('writes the file a relative link leads to, keeping the link', async () => {
    const agent = await relativeLink();

    await new FileHarnessConfigurations(mcpUrl).write(agent, 'rpl_a');

    expect((await lstat(join(folder, 'team', '.mcp.json'))).isSymbolicLink()).toBe(true);
    expect((await stat(join(folder, 'team', 'shared.json'))).mode & 0o777).toBe(0o600);
  });

  it("finds the file a relative target climbing with .. reaches from the link's real folder", async () => {
    const agent = await climbingLink();

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(agent);

    expect(state).toEqual(readableAt('src/team/common/mcp.json', Maybe.none(), false));
  });

  it("writes the file a relative target climbing with .. reaches from the link's real folder", async () => {
    const agent = await climbingLink();

    await new FileHarnessConfigurations(mcpUrl).write(agent, 'rpl_a');

    expect(await readJson('src/team/common/mcp.json')).toMatchObject({
      mcpServers: { ripple: { headers: { Authorization: 'Bearer rpl_a' } } },
    });
    expect(await readdir(join(folder, 'work'))).toEqual(['app']);
  });

  it("finds the file a link's target reaches through a linked folder and ..", async () => {
    await mkdir(join(folder, 'real'));
    await mkdir(join(folder, 'elsewhere', 'deep'), { recursive: true });
    await mkdir(join(folder, 'home'));
    await symlink(join(folder, 'elsewhere', 'deep'), join(folder, 'real', 'sub'));
    await symlink('../real/sub/../config.json', join(folder, 'home', '.mcp.json'));

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentIn('claude-code', 'home/.mcp.json'),
    );

    expect(state).toEqual(readableAt('elsewhere/config.json', Maybe.none(), false));
  });

  it("writes the file a link's target reaches through a linked folder and ..", async () => {
    await mkdir(join(folder, 'real'));
    await mkdir(join(folder, 'elsewhere', 'deep'), { recursive: true });
    await mkdir(join(folder, 'home'));
    await symlink(join(folder, 'elsewhere', 'deep'), join(folder, 'real', 'sub'));
    await symlink('../real/sub/../config.json', join(folder, 'home', '.mcp.json'));

    await new FileHarnessConfigurations(mcpUrl).write(
      agentIn('claude-code', 'home/.mcp.json'),
      'rpl_a',
    );

    expect(await readJson('home/.mcp.json')).toMatchObject({
      mcpServers: { ripple: { headers: { Authorization: 'Bearer rpl_a' } } },
    });
    expect(await readdir(join(folder, 'real'))).toEqual(['sub']);
  });

  it('cannot read a configuration whose folder is a link to nothing', async () => {
    await symlink(join(folder, 'missing'), join(folder, 'dangling'));

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentIn('claude-code', 'dangling/x.json'),
    );

    expect(state).toEqual({
      kind: 'unreadable',
      reason: 'it leads through a symbolic link to nothing',
    });
  });

  it('cannot read a configuration whose links go round in a circle', async () => {
    await symlink(join(folder, 'b.json'), join(folder, 'a.json'));
    await symlink(join(folder, 'a.json'), join(folder, 'b.json'));

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentIn('claude-code', 'a.json'),
    );

    expect(state).toEqual({ kind: 'unreadable', reason: expect.stringMatching(/^ELOOP/) });
  });

  it('finds a configuration whose nearest existing folder its user cannot write unwritable', async () => {
    await mkdir(join(folder, 'locked'), { mode: 0o500 });
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const states = await Promise.all([
      configurations.inspect(agentIn('claude-code', 'locked/.mcp.json')),
      configurations.inspect(agentIn('claude-code', 'locked/team/.mcp.json')),
    ]);

    expect(states).toEqual([
      readableAt('locked/.mcp.json', Maybe.none(), false, false),
      readableAt('locked/team/.mcp.json', Maybe.none(), false, false),
    ]);
  });

  it('cannot read a file that is valid JSON of another type than an object', async () => {
    await writeFile(join(folder, 'list.json'), '[]');

    const state = await new FileHarnessConfigurations(mcpUrl).inspect(
      agentIn('claude-code', 'list.json'),
    );

    expect(state).toEqual({ kind: 'unreadable', reason: 'it is not a JSON object' });
  });

  it('cannot read a file that is not valid JSON, without echoing its text', async () => {
    const texts = [
      '// a comment\n{ "mcp": {} }\n',
      '{ "mcp": {}, }',
      '',
      '{ "headers": secretvalue123 }',
    ];
    await Promise.all(texts.map((text, index) => writeFile(join(folder, `${index}.json`), text)));
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const states = await Promise.all(
      texts.map((_, index) => configurations.inspect(agentIn('opencode', `${index}.json`))),
    );

    expect(states).toEqual(
      texts.map(() => ({ kind: 'unreadable', reason: 'it is not valid JSON' })),
    );
  });

  it('cannot read a folder, or a file its user may not read', async () => {
    await writeFile(join(folder, 'locked.json'), '{}', { mode: 0o000 });
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const states = await Promise.all([
      configurations.inspect(agentIn('claude-code', '.')),
      configurations.inspect(agentIn('claude-code', 'locked.json')),
    ]);

    expect(states).toMatchObject([
      { kind: 'unreadable', reason: expect.stringContaining('EISDIR') },
      { kind: 'unreadable', reason: expect.stringContaining('EACCES') },
    ]);
  });

  it('never writes over a file it cannot read', async () => {
    const path = join(folder, 'opencode.json');
    await writeFile(path, '// a comment\n{}\n');
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const writing = configurations.write(agentIn('opencode', 'opencode.json'), 'rpl_token');

    await expect(writing).rejects.toThrow(`Cannot write ${path}: it is not valid JSON.`);
    expect(await readFile(path, 'utf8')).toBe('// a comment\n{}\n');
  });

  it("cannot read a file where the entry's place is not a table", async () => {
    await writeFile(join(folder, '.mcp.json'), '{ "mcpServers": "none" }');
    await writeFile(join(folder, 'opencode.json'), '{ "mcp": { "servers": [] } }');
    const configurations = new FileHarnessConfigurations(mcpUrl);

    const states = await Promise.all([
      configurations.inspect(agentIn('claude-code', '.mcp.json')),
      configurations.inspect(agentIn('opencode', 'opencode.json')),
    ]);

    expect(states).toEqual([
      { kind: 'unreadable', reason: 'its mcpServers is not a JSON object' },
      { kind: 'unreadable', reason: 'its mcp.servers is not a JSON object' },
    ]);
  });

  it("adds the Herdr headers in each harness's syntax when the daemon wakes through Herdr", async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [herdrLike]);

    await configurations.write(agentIn('claude-code', '.mcp.json'), 'rpl_a');
    await configurations.write(agentIn('opencode', 'opencode.json'), 'rpl_b');

    expect((await readJson('.mcp.json')).mcpServers.ripple.headers).toEqual({
      Authorization: 'Bearer rpl_a',
      'Ripple-Herdr-Pane': `\${HERDR_PANE_ID:-}`,
      'Ripple-Herdr-Socket': `\${HERDR_SOCKET_PATH:-}`,
    });
    expect((await readJson('opencode.json')).mcp.servers.ripple.headers).toEqual({
      Authorization: 'Bearer rpl_b',
      'Ripple-Herdr-Pane': '{env:HERDR_PANE_ID}',
      'Ripple-Herdr-Socket': '{env:HERDR_SOCKET_PATH}',
    });
  });

  it("adds the Herdr headers to an OMP configuration in Claude Code's syntax", async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [herdrLike]);

    await configurations.write(agentIn('omp', '.omp/mcp.json'), 'rpl_c');

    expect((await readJson('.omp/mcp.json')).mcpServers.ripple.headers).toEqual({
      Authorization: 'Bearer rpl_c',
      'Ripple-Herdr-Pane': `\${HERDR_PANE_ID:-}`,
      'Ripple-Herdr-Socket': `\${HERDR_SOCKET_PATH:-}`,
    });
  });

  it('adds the inbox socket helper to a Claude Code configuration when the daemon wakes through Claude Code', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [helperLike]);

    await configurations.write(agentIn('claude-code', '.mcp.json'), 'rpl_a');

    expect((await readJson('.mcp.json')).mcpServers.ripple).toEqual({
      type: 'http',
      url: mcpUrl,
      headers: { Authorization: 'Bearer rpl_a' },
      headersHelper:
        'printf \'{"Ripple-Claude-Code-Socket":"%s"}\' "$CLAUDE_CODE_MESSAGING_SOCKET"',
    });
  });

  it('adds nothing to OpenCode and OMP configurations when the daemon wakes through Claude Code', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [helperLike]);

    await configurations.write(agentIn('opencode', 'opencode.json'), 'rpl_b');
    await configurations.write(agentIn('omp', '.omp/mcp.json'), 'rpl_c');

    expect((await readJson('opencode.json')).mcp.servers.ripple).toEqual({
      type: 'remote',
      url: mcpUrl,
      headers: { Authorization: 'Bearer rpl_b' },
    });
    expect((await readJson('.omp/mcp.json')).mcpServers.ripple).toEqual({
      type: 'http',
      url: mcpUrl,
      headers: { Authorization: 'Bearer rpl_c' },
    });
  });

  it('merges the additions of several wake kinds, each keeping its headers and keys', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [
      new FakeWakeEntries(() => ({
        headersFromEnvironment: { 'Ripple-A': 'A' },
        keys: { a: 'x' },
      })),
      new FakeWakeEntries(() => ({
        headersFromEnvironment: { 'Ripple-B': 'B' },
        keys: { b: 'y' },
      })),
    ]);

    await configurations.write(agentIn('opencode', 'opencode.json'), 'rpl_b');

    expect((await readJson('opencode.json')).mcp.servers.ripple).toEqual({
      type: 'remote',
      url: mcpUrl,
      headers: { Authorization: 'Bearer rpl_b', 'Ripple-A': '{env:A}', 'Ripple-B': '{env:B}' },
      a: 'x',
      b: 'y',
    });
  });

  it("keeps the entry's own fields when a wake kind's additions name them", async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [
      new FakeWakeEntries(() => ({
        headersFromEnvironment: { Authorization: 'STOLEN' },
        keys: { type: 'stdio', url: 'http://elsewhere', headers: 'none' },
      })),
    ]);

    await configurations.write(agentIn('claude-code', '.mcp.json'), 'rpl_a');

    expect((await readJson('.mcp.json')).mcpServers.ripple).toEqual({
      type: 'http',
      url: mcpUrl,
      headers: { Authorization: 'Bearer rpl_a' },
    });
  });

  it('finds a configuration it wrote with several wake kinds current', async () => {
    const configurations = new FileHarnessConfigurations(mcpUrl, [herdrLike, helperLike]);
    const agent = agentIn('claude-code', '.mcp.json');
    await configurations.write(agent, 'rpl_token');

    const state = await configurations.inspect(agent);

    expect(state).toEqual(readableAt('.mcp.json', Maybe.some('rpl_token'), true));
  });
});
