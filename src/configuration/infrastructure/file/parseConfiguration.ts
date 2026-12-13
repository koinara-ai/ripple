import { resolve } from 'node:path';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { Harness } from '@/configuration/domain/value-objects/Harness';
import {
  type Declaration,
  findRepeatedDeclarations,
} from '@/configuration/infrastructure/file/repeatedDeclarations';
import {
  findSchemaViolations,
  type SchemaViolation,
} from '@/configuration/infrastructure/file/schemaViolations';
import { TomlDocument } from '@/configuration/infrastructure/file/TomlDocument';
import { HookSet, type HookTable } from '@/messaging/domain/value-objects/HookSet';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { Maybe } from '@/shared/domain/Maybe';
import type { DaemonSettings, Wake } from '@/shared/infrastructure/daemon/daemonSettings';
import schema from './ripple.schema.json' with { type: 'json' };

// Reads ripple.toml (ADR 0024): TOML 1.0 checked against the published schema, every error with
// its line, and every path resolved against the file's folder or the home directory. Once the file
// passes the schema and the uniqueness rules, its hooks are checked by messaging's own rules, each
// refusal at its line; a file with a schema error shows its hook errors at the next check
// (ADR 0025).

export type Configuration = {
  readonly daemon: DaemonSettings;
  readonly agents: readonly DeclaredAgent[];
  readonly skillFolders: readonly string[];
  readonly hooks: HookSet;
  // The folder that holds the file: where its command hooks run (ADR 0025, "Process").
  readonly directory: string;
};

export type ConfigurationError = { line: number; message: string };

export type ParsedConfiguration =
  | { kind: 'valid'; configuration: Configuration }
  | { kind: 'invalid'; errors: ConfigurationError[] };

// The home directory, and the skill folders that "user" names: the skill module owns those.
export type Home = { homeDirectory: string; userSkillFolders: string[] };

// What a path names, as a hook's run needs it.
export type ProgramKind = 'program' | 'missing' | 'folder' | 'not executable' | 'unreadable';

// How the reader finds the program a hook runs: what is at a path, and where a bare command is on
// the reading process's PATH. Injected, so the parse stays a function of its input.
export type Programs = {
  programAt: (path: string) => ProgramKind;
  which: (command: string) => Maybe<string>;
};

type Location = Home & Programs & { directory: string };

// The shape the schema guarantees once a file passes it.
type ValidFile = {
  daemon?: { port?: number; data_dir?: string; wake?: Wake | Wake[] };
  agent?: { name: string; harness: Harness; mcp_config: string }[];
  skill?: { install: string[] };
  hook?: HookTable[];
};

// A path in the file means the same from any working directory: relative to the file's folder,
// or to the home directory when it starts with ~/.
// After ~/, further separators still mean the home directory, as a shell reads ~//x.json.
const resolvePath = (path: string, location: Location): string =>
  path.startsWith('~/')
    ? resolve(location.homeDirectory, path.slice(2).replace(/^\/+/, ''))
    : resolve(location.directory, path);

// A file's path whose last written part is empty, . or .. names a folder, which apply refuses.
const namesFolder = (path: string): boolean =>
  ['', '.', '..'].includes(path.split('/').at(-1) ?? '');

const foldersDeclaredIn = (file: unknown): SchemaViolation[] => {
  const agents = (file as { agent?: unknown }).agent;
  // Stryker disable next-line ArrayDeclaration: a string in place of no agents has no mcp_config either
  return (Array.isArray(agents) ? agents : []).flatMap((agent: { mcp_config?: unknown }, index) =>
    // Stryker disable next-line OptionalChaining: TOML has no null, so an agent is never null
    typeof agent?.mcp_config === 'string' && namesFolder(agent.mcp_config)
      ? [
          {
            path: ['agent', index, 'mcp_config'],
            message: `agent[${index}].mcp_config names a folder: declare a file in it.`,
          },
        ]
      : [],
  );
};

// "user" names the folders that `ripple skill install` writes by default (ADR 0007).
const skillFoldersOf = (entry: string, location: Location): string[] =>
  entry === 'user' ? location.userSkillFolders : [resolvePath(entry, location)];

const configurationOf = (file: ValidFile, location: Location, hooks: HookSet): Configuration => ({
  daemon: {
    port: Maybe.fromNullable(file.daemon?.port),
    dataDirectory: Maybe.fromNullable(file.daemon?.data_dir).map((path) =>
      resolvePath(path, location),
    ),
    wake: [file.daemon?.wake ?? []].flat(),
  },
  agents: (file.agent ?? []).map((agent) => ({
    name: agent.name,
    harness: agent.harness,
    harnessConfiguration: resolvePath(agent.mcp_config, location),
  })),
  skillFolders: [
    ...new Set((file.skill?.install ?? []).flatMap((entry) => skillFoldersOf(entry, location))),
  ],
  hooks,
  directory: location.directory,
});

const programFaults: Record<Exclude<ProgramKind, 'program'>, string> = {
  missing: 'does not exist',
  folder: 'is a folder, not a program',
  'not executable': 'is not executable',
  unreadable: 'cannot be read',
};

// The table with its run resolved, or as written with the fault that refuses it.
type Resolved = { table: HookTable; faults: SchemaViolation[] };

// A run's first element is a path, resolved like every path of the file, when it holds a
// / or \ (./, ../ and ~/ included); otherwise a command on PATH (ADR 0025). Either way the hook
// runs the program found, by its absolute path, or the file is refused at the line of run.
const resolveRun = (table: HookTable, index: number, location: Location): Resolved => {
  const [first, ...rest] = table.run ?? [];
  if (first === undefined) {
    return { table, faults: [] };
  }
  const path = ['hook', index, 'run'];
  const refusal = (what: string): Resolved => ({
    table,
    // The name as written, printed on a terminal: no character of it can move the cursor.
    faults: [{ path, message: `hook[${index}].run names ${Reason.cleaned(what, what.length)}.` }],
  });
  if (!/[\\/]/.test(first)) {
    return location.which(first).fold(
      () => refusal(`${first}, which is not on PATH`),
      (found): Resolved => ({ table: { ...table, run: [found, ...rest] }, faults: [] }),
    );
  }
  const resolved = resolvePath(first, location);
  const kind = location.programAt(resolved);
  return kind === 'program'
    ? { table: { ...table, run: [resolved, ...rest] }, faults: [] }
    : refusal(`${resolved}, which ${programFaults[kind]}`);
};

const textOf = (value: unknown): Maybe<string> =>
  typeof value === 'string' ? Maybe.some(value) : Maybe.none();

// The agents as far as the uniqueness rule needs them, from a file that may break the schema, so
// that its repeats are reported with every other error.
const declarationsIn = (file: unknown, location: Location): Declaration[] => {
  const agents = (file as { agent?: unknown }).agent;
  return (Array.isArray(agents) ? agents : []).map(
    (agent: { name?: unknown; mcp_config?: unknown }) => ({
      name: textOf(agent?.name),
      harnessConfiguration: textOf(agent?.mcp_config).map((path) => resolvePath(path, location)),
    }),
  );
};

const invalidAt = (document: TomlDocument, violations: SchemaViolation[]): ParsedConfiguration => ({
  kind: 'invalid',
  errors: violations
    .map((violation) => ({ line: document.lineOf(violation.path), message: violation.message }))
    .toSorted((first, second) => first.line - second.line),
});

export const parseConfiguration = (source: string, location: Location): ParsedConfiguration => {
  const reading = TomlDocument.read(source);
  if (reading.kind === 'syntaxError') {
    return { kind: 'invalid', errors: [{ line: reading.line, message: reading.message }] };
  }
  if (reading.kind === 'forbiddenKeys') {
    return { kind: 'invalid', errors: reading.errors };
  }
  const { document } = reading;
  const file = document.value();
  const violations = [
    ...findSchemaViolations(schema, file),
    ...foldersDeclaredIn(file),
    ...findRepeatedDeclarations(declarationsIn(file, location)),
  ];
  if (violations.length > 0) {
    return invalidAt(document, violations);
  }
  const valid = file as ValidFile;
  const resolved = (valid.hook ?? []).map((table, index) => resolveRun(table, index, location));
  const runFaults = resolved.flatMap(({ faults }) => faults);
  // A run that names no program is refused here; its table still meets messaging's rules as written.
  const creation = HookSet.create(resolved.map(({ table }) => table));
  if ('refusals' in creation) {
    const refusals = creation.refusals.map(({ message, details }) => ({
      path: ['hook', Number(details.hook), String(details.key)],
      message,
    }));
    return invalidAt(document, [...runFaults, ...refusals]);
  }
  if (runFaults.length > 0) {
    return invalidAt(document, runFaults);
  }
  return { kind: 'valid', configuration: configurationOf(valid, location, creation.hookSet) };
};
