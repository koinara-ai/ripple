import { constants } from 'node:fs';
import { access, lstat, mkdir, readFile, readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { WakeEntries } from '@/configuration/application/ports/WakeEntries';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { Harness } from '@/configuration/domain/value-objects/Harness';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';
import { collapseSeparators } from '@/configuration/infrastructure/collapseSeparators';
import { Maybe } from '@/shared/domain/Maybe';
import {
  replaceFile,
  type TemporaryPathOf,
  temporaryPathFor,
} from '@/shared/infrastructure/temporaryPath';

type Table = Record<string, unknown>;

// Each harness value names one format, verified with a named release of the harness, and its
// format never changes (ADR 0024): Claude Code 2.1.345, OpenCode 2.4.1, OMP 19.4.11. OMP reads
// Claude Code's format, its Herdr headers included.
type HarnessFormat = {
  entryPath: string[];
  serverType: string;
  newFile: Table;
  environmentVariable: (name: string) => string;
};

// Claude Code's format, which OMP reads too. Each value's format still never changes on its own:
// the OMP integration test pins OMP's whole output, so a change made here for Claude Code alone
// fails it.
const claudeCodeFormat: HarnessFormat = {
  entryPath: ['mcpServers', 'ripple'],
  serverType: 'http',
  newFile: {},
  environmentVariable: (name) => `\${${name}:-}`,
};

const formats: Record<Exclude<Harness, 'plugin'>, HarnessFormat> = {
  'claude-code': claudeCodeFormat,
  opencode: {
    entryPath: ['mcp', 'servers', 'ripple'],
    serverType: 'remote',
    newFile: { $schema: 'https://opencode.ai/config.json' },
    environmentVariable: (name) => `{env:${name}}`,
  },
  omp: claudeCodeFormat,
};

const withValueAt = (table: Table, [key, ...rest]: string[], value: unknown): Table => {
  if (key === undefined) {
    return table;
  }
  const inner = (table[key] ?? {}) as Table;
  return { ...table, [key]: rest.length === 0 ? value : withValueAt(inner, rest, value) };
};

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

type Existing = { kind: 'table'; table: Table } | { kind: 'unreadable'; reason: string };

const isTable = (value: unknown): value is Table =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readText = async (path: string): Promise<Maybe<string>> => {
  try {
    return Maybe.some(await readFile(path, 'utf8'));
  } catch (error) {
    if (isMissing(error)) {
      return Maybe.none();
    }
    throw error;
  }
};

// The parser's message is never passed on: it quotes the text it stopped at, which in a
// hand-edited file can be an unquoted token, and apply never prints one (ADR 0024).
const parsedTable = (text: string): Existing => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: 'unreadable', reason: 'it is not valid JSON' };
  }
  return isTable(value)
    ? { kind: 'table', table: value }
    : { kind: 'unreadable', reason: 'it is not a JSON object' };
};

// The tables that hold the entry must be tables, or writing the entry would replace them.
const blockedPlace = (table: Table, entryPath: string[]): Maybe<string> =>
  Maybe.fromNullable(
    entryPath
      .slice(0, -1)
      .map((_, index) => entryPath.slice(0, index + 1))
      .find((place) => {
        const value = valueAt(table, place);
        return value !== undefined && !isTable(value);
      })
      ?.join('.'),
  );

const withRoomForEntry = (existing: Existing, format: HarnessFormat): Existing =>
  existing.kind === 'unreadable'
    ? existing
    : blockedPlace(existing.table, format.entryPath).fold<Existing>(
        () => existing,
        (place) => ({ kind: 'unreadable', reason: `its ${place} is not a JSON object` }),
      );

// A missing file starts as the harness's new file. One apply cannot read, a folder or a file its
// user may not read included, is never overwritten: the plan refuses it with the reason.
const readExisting = async (path: string, format: HarnessFormat): Promise<Existing> => {
  try {
    return (await readText(path)).fold<Existing>(
      () => ({ kind: 'table', table: format.newFile }),
      (text) => withRoomForEntry(parsedTable(text), format),
    );
  } catch (error) {
    return { kind: 'unreadable', reason: reasonOf(error) };
  }
};

// A new file at mode 0600 renamed over the old one: no reader ever sees half a file, and the
// file is private even when the one it replaces was not. The new file has a name no one can
// guess and must not exist yet, so a file or link planted beside the configuration is never
// written through. Its name starts with the configuration's, which a .gitignore line for the
// configuration followed by * also covers, should an apply be stopped before the rename.
const writePrivately = async (
  path: string,
  content: Table,
  temporaryPathOf: TemporaryPathOf,
): Promise<void> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await replaceFile(path, `${JSON.stringify(content, null, 2)}\n`, {
    mode: 0o600,
    temporaryPathOf,
  });
};

// A folder that is a link to nothing cannot be created through: a write would fail after the
// daemon issued a token, so the configuration is unreadable before the plan registers anyone.
const refuseDanglingLink = async (path: string): Promise<void> => {
  const isLink = await lstat(path).then(
    (entry) => entry.isSymbolicLink(),
    () => false,
  );
  if (isLink) {
    throw new Error('it leads through a symbolic link to nothing');
  }
};

// The nearest path at or above `path` that exists, through every symbolic link, and the names
// below it that do not exist yet.
const nearestExisting = async (
  path: string,
  below: string[] = [],
): Promise<{ existing: string; below: string[] }> => {
  try {
    return { existing: await realpath(path), below };
  } catch (error) {
    if (!isMissing(error) || dirname(path) === path) {
      throw error;
    }
    await refuseDanglingLink(path);
    return nearestExisting(dirname(path), [basename(path), ...below]);
  }
};

// Where a harness configuration really is, and the folder that decides whether it can be
// written: the temporary file is created and renamed there, or its missing folders under it.
type Location = { realPath: string; writableFolder: string };

// The kernel's stat refuses a path with too many links before the walk starts. This limit is
// only a backstop against links that change during the walk, so it is the highest any kernel
// uses (Linux, 40), never lower than what the kernel itself opens.
const mostLinks = 40;

const linkTargetOf = async (path: string): Promise<Maybe<string>> => {
  try {
    const entry = await lstat(path);
    if (!entry.isSymbolicLink()) {
      return Maybe.none();
    }
    // A relative target is read from the link's folder, and each `..` in it from where the part
    // before it leads, which may be another link. So it is joined to the link's folder as text,
    // never normalized, and lstat and realpath resolve the whole path as the kernel does.
    const target = await readlink(path);
    return Maybe.some(isAbsolute(target) ? target : `${dirname(path)}${sep}${target}`);
  } catch (error) {
    if (isMissing(error)) {
      return Maybe.none();
    }
    throw error;
  }
};

const endsInSeparator = (path: string): boolean => path.endsWith(sep) || path.endsWith('/');

const isDotName = (name: string): boolean => name === '.' || name === '..';

// The file at a path that is not a link. Its nearest existing folder is found through realpath,
// which resolves every `..` and link among existing folders as the kernel does. Below a folder
// that does not exist, the kernel cannot resolve `.` or `..` either.
const locateFile = async (path: string): Promise<Location> => {
  const name = basename(path);
  if (isDotName(name)) {
    throw new Error('it leads to a folder');
  }
  const { existing, below } = await nearestExisting(dirname(path));
  if (below.some(isDotName)) {
    throw new Error('it leads through . or .. under a folder that does not exist');
  }
  return { realPath: join(existing, ...below, name), writableFolder: existing };
};

const followToFile = async (path: string, linksFollowed: number): Promise<Location> => {
  if (linksFollowed > mostLinks) {
    throw new Error('it leads through too many symbolic links');
  }
  const collapsed = collapseSeparators(path, sep);
  if (endsInSeparator(collapsed)) {
    throw new Error('it leads to a folder');
  }
  return (await linkTargetOf(collapsed)).fold<Promise<Location>>(
    () => locateFile(collapsed),
    (linked) => followToFile(linked, linksFollowed + 1),
  );
};

// Gives the file the kernel opens for the declared path, or refuses it, which makes the
// configuration unreadable at plan time, before any change. The rule: what the kernel cannot
// resolve is refused with its reason; a path naming a folder is refused; links on the last part
// are followed as the kernel follows them, their targets never normalized; and below the nearest
// existing folder only plain names may follow. The file itself is never opened, only stat'ed.
const locate = async (path: string): Promise<Location> => {
  await stat(path).catch((error: unknown) => {
    if (!isMissing(error)) {
      throw error;
    }
  });
  return followToFile(path, 0);
};

const canWrite = (folder: string): Promise<boolean> =>
  access(folder, constants.W_OK).then(
    () => true,
    () => false,
  );

// Only its user may read a file that holds a token. Windows has no mode bits, and Ripple sets
// and checks no ACL there (ADR 0016).
const isPrivate = async (path: string, platform: NodeJS.Platform): Promise<boolean> =>
  platform === 'win32' || ((await stat(path)).mode & 0o077) === 0;

const valueAt = (table: unknown, path: string[]): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null ? (value as Table)[key] : undefined,
    table,
  );

const tokenIn = (entry: unknown): Maybe<string> =>
  Maybe.fromNullable(
    /^Bearer (\S+)$/.exec(String(valueAt(entry, ['headers', 'Authorization'])))?.[1],
  );

// Each harness's MCP configuration file, in that harness's own format (ADR 0024). The files hold
// agent tokens in clear text, so they are written at mode 0600.
export class FileHarnessConfigurations implements HarnessConfigurations {
  constructor(
    private readonly mcpUrl: string,
    private readonly wakes: readonly WakeEntries[] = [],
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly temporaryPathOf: TemporaryPathOf = temporaryPathFor,
  ) {}

  // Whatever stops the reading, such as a file removed between its read and its mode's, leaves
  // the configuration unreadable, with the reason.
  async inspect(agent: DeclaredAgent): Promise<HarnessConfigurationState> {
    try {
      return await this.read(agent);
    } catch (error) {
      return { kind: 'unreadable', reason: reasonOf(error) };
    }
  }

  private async read(agent: DeclaredAgent): Promise<HarnessConfigurationState> {
    const location = await locate(agent.harnessConfiguration);
    const { harness } = agent;
    if (harness === 'plugin') {
      return this.readTokenFile(location);
    }
    const format = formats[harness];
    const existing = await readExisting(location.realPath, format);
    if (existing.kind === 'unreadable') {
      return existing;
    }
    const entry = valueAt(existing.table, format.entryPath);
    const token = tokenIn(entry);
    const current = token.fold(
      () => false,
      (held) => Bun.deepEquals(entry, this.entryFor(harness, held)),
    );
    return {
      kind: 'readable',
      token,
      current: current && (await isPrivate(location.realPath, this.platform)),
      writable: await canWrite(location.writableFolder),
      realPath: location.realPath,
    };
  }

  // A plugin agent's file holds the token and a newline, nothing else: the operator gives it to the
  // session as RIPPLE_TOKEN. It is current when it holds a token and is private.
  private async readTokenFile(location: Location): Promise<HarnessConfigurationState> {
    const token = Maybe.fromNullable(
      (await readText(location.realPath)).fold(
        () => undefined,
        (held) => held.trim() || undefined,
      ),
    );
    return {
      kind: 'readable',
      token,
      current: token.isSome() && (await isPrivate(location.realPath, this.platform)),
      writable: await canWrite(location.writableFolder),
      realPath: location.realPath,
    };
  }

  // A configuration that is a symbolic link keeps it: the file it leads to is replaced, so that
  // file, which holds the token, is the one made private.
  async write(agent: DeclaredAgent, token: string): Promise<void> {
    const { realPath } = await locate(agent.harnessConfiguration);
    if (agent.harness === 'plugin') {
      await mkdir(dirname(realPath), { recursive: true, mode: 0o700 });
      await replaceFile(realPath, `${token}\n`, {
        mode: 0o600,
        temporaryPathOf: this.temporaryPathOf,
      });
      return;
    }
    const format = formats[agent.harness];
    const existing = await readExisting(realPath, format);
    if (existing.kind === 'unreadable') {
      throw new Error(`Cannot write ${agent.harnessConfiguration}: ${existing.reason}.`);
    }
    const content = withValueAt(
      existing.table,
      format.entryPath,
      this.entryFor(agent.harness, token),
    );
    await writePrivately(realPath, content, this.temporaryPathOf);
  }

  // Each bound wake kind adds its headers, in the harness's own syntax, and its keys; several
  // kinds' additions merge.
  private entryFor(harness: Exclude<Harness, 'plugin'>, token: string): Table {
    const format = formats[harness];
    const additions = this.wakes.map((wake) => wake.additionsFor(harness));
    const wakeHeaders = additions.flatMap(({ headersFromEnvironment }) =>
      Object.entries(headersFromEnvironment).map(([name, variable]) => [
        name,
        format.environmentVariable(variable),
      ]),
    );
    const authorization = { Authorization: `Bearer ${token}` };
    const entry = {
      type: format.serverType,
      url: this.mcpUrl,
      headers: { ...authorization, ...Object.fromEntries(wakeHeaders), ...authorization },
    };
    // The entry's own fields spread again last: no kind replaces them, and they keep their place.
    return {
      ...entry,
      ...Object.fromEntries(additions.flatMap(({ keys }) => Object.entries(keys))),
      ...entry,
    };
  }
}
