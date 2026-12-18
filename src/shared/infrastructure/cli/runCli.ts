import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { Maybe } from '@/shared/domain/Maybe';
import {
  parseWakes,
  resolveDataDirectory,
  resolvePort,
} from '@/shared/infrastructure/daemon/daemonSettings';
import { serveDaemon } from '@/shared/infrastructure/daemon/serveDaemon';
import { Factory } from '@/shared/infrastructure/factory';
import { version } from '../../../../package.json' with { type: 'json' };
import { CommandFailure, type CommandOutput, type ExitCode, stopSignals } from './CommandFailure';
import { DaemonAnswer } from './DaemonAnswer';
import { stopForWriteError } from './stopForWriteError';

// Reads the command line and runs one command. Results go to stdout, and so does the JSON of a
// `ripple call` refusal (ADR 0045); everything else goes to stderr,
// and the exit code follows ADR 0013: 0 done, 1 refused or failed, 2 usage error, 3 daemon unreachable,
// and 128 plus the signal's number for an apply that SIGINT or SIGTERM interrupted (ADR 0024).

const usage = `usage: ripple <command>

Commands:
  serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr|claude-code|opencode|in-session]...
                                           run the daemon in the foreground
  agent add <name>                         register an agent and print its token
  agent rotate <name>                      print a new token; the old one stops working
  agent remove <name>                      revoke an agent's token, keeping its messages
  agent list                               list the agents with their status and presence
  agent contacts set <agent> <name>...     set an agent's contacts, the only agents it sees and sends to
  agent contacts clear <agent>             clear an agent's contacts, so it reaches every agent not scoped
  agent contacts show <agent>              print an agent's contacts
  hold list                                list the messages hooks hold, oldest first
  hold release <id>                        run the message's remaining hooks and deliver it if they pass
  hold reject <id>                         reject a held message for good
  hook list                                list the hooks the daemon runs, in chain order
  waiting [--json]                         list the held messages and pending questions of every agent, oldest first
  inspect inbox <agent>                    list an agent's open messages, without content
  inspect message <id>                     show one message with its content and states
  inspect conversation <id>                show every message of the conversation of a message
  inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]
                                           find an agent's messages, without content
  watch                                    print every message as it is sent, from the last ten
  call <tool> ['<json arguments>'] [--body-file <path> | --body-stdin] [--token-file <path>]
                                           call an agent tool as the agent whose token it reads
  config check [--config <path>]           check ripple.toml, naming the line of every error
  apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...
                                           bring the daemon and harness files in line with ripple.toml
  skill install [--dir <path>]...          install the agent skill for the harnesses
  skill print                              print the agent skill
  wake install omp [--dir <path>]...       install the OMP extension that wakes an idle OMP agent
  --version                                print the version
  --help                                   print this help
  agent, hold, hook, inspect and waiting commands take --config <path>, to reach the daemon its [daemon] table names
`;

const usageFailure = (commandUsage: string) =>
  new CommandFailure(`usage: ripple ${commandUsage}`, 2);

// Keeps parseArgs' reason (an unknown option, a missing value) before the usage line.
const optionsFailure = (error: unknown, commandUsage: string) => {
  const reason = error instanceof Error ? `${error.message}\n` : '';
  return new CommandFailure(`${reason}usage: ripple ${commandUsage}`, 2);
};

const dataDirectoryFrom = (option: Maybe<string>, configured: Maybe<string>) =>
  resolveDataDirectory({
    option,
    configured,
    environment: process.env,
    platform: process.platform,
    homeDirectory: homedir(),
  });

const portFrom = (option: Maybe<string>, configured: Maybe<number>) => {
  try {
    return resolvePort({ option, configured, environment: process.env });
  } catch (error) {
    throw new CommandFailure(error instanceof Error ? error.message : String(error), 2);
  }
};

const configurationFileOption = { config: { type: 'string' } } as const;

const defaultConfigurationFile = 'ripple.toml';

const serve = async (args: string[]): Promise<CommandOutput> => {
  const parsed = (() => {
    try {
      return parseArgs({
        args,
        options: {
          ...configurationFileOption,
          port: { type: 'string' },
          'data-dir': { type: 'string' },
          wake: { type: 'string', multiple: true },
        },
        strict: true,
      });
    } catch (error) {
      throw optionsFailure(error, serveUsage);
    }
  })();
  const wakeOptions = (() => {
    try {
      return parseWakes(parsed.values.wake ?? []);
    } catch (error) {
      throw optionsFailure(error, serveUsage);
    }
  })();
  const { daemon: configured, hooks } = await Factory.readServeSettings(
    Maybe.fromNullable(parsed.values.config),
    homedir(),
  );
  // --wake replaces the file's whole list, as every flag wins over the file (ADR 0024).
  const wake = wakeOptions.length > 0 ? wakeOptions : configured.wake;
  const dataDirectory = dataDirectoryFrom(
    Maybe.fromNullable(parsed.values['data-dir']),
    configured.dataDirectory,
  );
  const port = portFrom(Maybe.fromNullable(parsed.values.port), configured.port);
  try {
    await serveDaemon({
      dataDirectory,
      port,
      version,
      announcements: Factory.describeHooks(hooks.hookSet),
      // SIGHUP stops it only from a terminal, which closing sends it; detached (nohup, a service
      // manager, stdout redirected), SIGHUP keeps the disposition it inherited (ADR 0013).
      stopSignals: process.stdout.isTTY ? ['SIGINT', 'SIGTERM', 'SIGHUP'] : ['SIGINT', 'SIGTERM'],
      createRequestHandler: (store, operatorToken) =>
        Factory.createDaemonRequestHandler(store, operatorToken, version, wake, hooks),
    });
  } catch (error) {
    throw new CommandFailure(error instanceof Error ? error.message : String(error), 1);
  }
  return { stdout: '', stderr: '' };
};

const serveUsage =
  'serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr|claude-code|opencode|in-session]...';

const contactsUsage = new Map([
  ['set', 'agent contacts set <agent> <name>...'],
  ['clear', 'agent contacts clear <agent>'],
  ['show', 'agent contacts show <agent>'],
]);

const everyContactsUsage = [...contactsUsage.values()].join('\n       ripple ');

const agentUsage = new Map([
  ['add', 'agent add <name>'],
  ['rotate', 'agent rotate <name>'],
  ['remove', 'agent remove <name>'],
  ['list', 'agent list'],
  ['contacts', everyContactsUsage],
]);

const agentUsageFailure = (subcommand: string) =>
  usageFailure(agentUsage.get(subcommand) ?? [...agentUsage.values()].join('\n       ripple '));

// Takes --config out of an operator command's arguments, wherever it stands, and reads the
// daemon's address from its [daemon] table; the environment still wins over the file (ADR 0024).
const daemonAddressFrom = async (
  args: string[],
): Promise<{ args: string[]; dataDirectory: string; port: number }> => {
  const { values, tokens } = parseArgs({
    args,
    options: configurationFileOption,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  if (typeof values.config === 'boolean' || values.config === '') {
    throw new CommandFailure(
      "Option '--config <path>' argument missing\nusage: ripple agent|hold|hook|inspect <command> --config <path>\n       ripple waiting [--json] --config <path>",
      2,
    );
  }
  const taken = new Set(
    tokens.flatMap((token) =>
      token.kind !== 'option' || token.name !== 'config'
        ? []
        : token.inlineValue
          ? [token.index]
          : [token.index, token.index + 1],
    ),
  );
  const configured = await Factory.readDaemonSettings(Maybe.fromNullable(values.config), homedir());
  return {
    args: args.filter((_, index) => !taken.has(index)),
    dataDirectory: dataDirectoryFrom(Maybe.none(), configured.dataDirectory),
    port: portFrom(Maybe.none(), configured.port),
  };
};

// `set` needs a name: an empty list from a script would otherwise clear the agent without a word.
// Clearing is its own subcommand (ADR 0042).
const contacts = (
  args: string[],
  createAgentCommands: () => AgentCommands,
): Promise<CommandOutput> => {
  const [subcommand = '', agent, ...names] = args;
  if (subcommand === 'set' && agent !== undefined && names.length > 0) {
    return createAgentCommands().setContacts(agent, names);
  }
  if (subcommand === 'clear' && agent !== undefined && names.length === 0) {
    return createAgentCommands().clearContacts(agent);
  }
  if (subcommand === 'show' && agent !== undefined && names.length === 0) {
    return createAgentCommands().showContacts(agent);
  }
  throw usageFailure(contactsUsage.get(subcommand) ?? everyContactsUsage);
};

type AgentCommands = ReturnType<typeof Factory.createAgentCommandHandler>;

const agent = async (commandArgs: string[]): Promise<CommandOutput> => {
  const { args, dataDirectory, port } = await daemonAddressFrom(commandArgs);
  const createAgentCommands = () => Factory.createAgentCommandHandler(dataDirectory, port, version);
  const [subcommand = '', ...operands] = args;
  if (subcommand === 'contacts') {
    return contacts(operands, createAgentCommands);
  }
  if (subcommand === 'list' && operands.length === 0) {
    return createAgentCommands().list();
  }
  const [name, ...extra] = operands;
  if (name === undefined || extra.length > 0) {
    throw agentUsageFailure(subcommand);
  }
  switch (subcommand) {
    case 'add':
      return createAgentCommands().add(name);
    case 'rotate':
      return createAgentCommands().rotate(name);
    case 'remove':
      return createAgentCommands().remove(name);
    default:
      throw agentUsageFailure(subcommand);
  }
};

const hook = async (commandArgs: string[]): Promise<CommandOutput> => {
  const { args, dataDirectory, port } = await daemonAddressFrom(commandArgs);
  if (args.length === 1 && args[0] === 'list') {
    return Factory.createHookCommandHandler(dataDirectory, port, version).list();
  }
  throw usageFailure('hook list');
};

// The table for the operator, or with --json the same list for scripts.
const waiting = async (commandArgs: string[]): Promise<CommandOutput> => {
  const { args, dataDirectory, port } = await daemonAddressFrom(commandArgs);
  const commands = Factory.createWaitingCommandHandler(dataDirectory, port, version);
  if (args.length === 0) {
    return commands.list();
  }
  if (args.length === 1 && args[0] === '--json') {
    return commands.listAsJson();
  }
  throw usageFailure('waiting [--json]');
};

const holdUsage = new Map([
  ['list', 'hold list'],
  ['release', 'hold release <id>'],
  ['reject', 'hold reject <id>'],
]);

const hold = async (commandArgs: string[]): Promise<CommandOutput> => {
  const { args, dataDirectory, port } = await daemonAddressFrom(commandArgs);
  const commands = Factory.createHoldCommandHandler(dataDirectory, port, version);
  const [subcommand = '', ...operands] = args;
  if (subcommand === 'list' && operands.length === 0) {
    return commands.list();
  }
  const [id, ...extra] = operands;
  if (id !== undefined && extra.length === 0 && subcommand === 'release') {
    return commands.release(id);
  }
  if (id !== undefined && extra.length === 0 && subcommand === 'reject') {
    return commands.reject(id);
  }
  throw usageFailure(holdUsage.get(subcommand) ?? [...holdUsage.values()].join('\n       ripple '));
};

const inspectSearchUsage =
  'inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]';

const inspectUsage = new Map([
  ['inbox', 'inspect inbox <agent>'],
  ['message', 'inspect message <id>'],
  ['conversation', 'inspect conversation <id>'],
  ['search', inspectSearchUsage],
]);

type InspectCommands = ReturnType<typeof Factory.createInspectCommandHandler>;

// The CLI reads the options only; the daemon judges their values (ADR 0027).
const inspectSearch = (args: string[], commands: InspectCommands): Promise<CommandOutput> => {
  const parsed = (() => {
    try {
      return parseArgs({
        args,
        options: {
          text: { type: 'string' },
          from: { type: 'string' },
          kind: { type: 'string' },
        },
        strict: true,
        allowPositionals: true,
      });
    } catch (error) {
      // Words of a message may start with a dash: parseArgs' reason says to write --text=-1.
      throw optionsFailure(error, inspectSearchUsage);
    }
  })();
  const [agent, ...extra] = parsed.positionals;
  if (agent === undefined || extra.length > 0) {
    throw usageFailure(inspectSearchUsage);
  }
  const criteria = Object.entries(parsed.values).flatMap(([name, value]): [string, string][] =>
    typeof value === 'string' ? [[name, value]] : [],
  );
  return commands.inspectSearch(agent, criteria);
};

const inspect = async (commandArgs: string[]): Promise<CommandOutput> => {
  const { args, dataDirectory, port } = await daemonAddressFrom(commandArgs);
  const commands = Factory.createInspectCommandHandler(dataDirectory, port, version);
  if (args[0] === 'search') {
    return inspectSearch(args.slice(1), commands);
  }
  const [subcommand = '', operand, ...extra] = args;
  if (!inspectUsage.has(subcommand) || operand === undefined || extra.length > 0) {
    throw usageFailure(
      inspectUsage.get(subcommand) ?? [...inspectUsage.values()].join('\n       ripple '),
    );
  }
  switch (subcommand) {
    case 'inbox':
      return commands.inspectInbox(operand);
    case 'message':
      return commands.inspectMessage(operand);
    default:
      return commands.inspectConversation(operand);
  }
};

const configUsage = 'config check [--config <path>]';

const config = (args: string[]): Promise<CommandOutput> => {
  const [subcommand, ...rest] = args;
  const parsed = (() => {
    try {
      return parseArgs({ args: rest, options: configurationFileOption, strict: true });
    } catch (error) {
      throw optionsFailure(error, configUsage);
    }
  })();
  if (subcommand !== 'check') {
    throw usageFailure(configUsage);
  }
  return Factory.createConfigCommandHandler(homedir()).check(
    parsed.values.config ?? defaultConfigurationFile,
  );
};

const applyUsage = 'apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...';

const apply = async (args: string[]): Promise<CommandOutput> => {
  const parsed = (() => {
    try {
      return parseArgs({
        args,
        options: {
          ...configurationFileOption,
          'dry-run': { type: 'boolean' },
          prune: { type: 'boolean' },
          rotate: { type: 'string', multiple: true },
        },
        strict: true,
      });
    } catch (error) {
      throw optionsFailure(error, applyUsage);
    }
  })();
  const configurationPath = parsed.values.config ?? defaultConfigurationFile;
  const configuration = await Factory.readConfiguration(configurationPath, homedir());
  const handler = Factory.createApplyCommandHandler({
    dataDirectory: dataDirectoryFrom(Maybe.none(), configuration.daemon.dataDirectory),
    port: portFrom(Maybe.none(), configuration.daemon.port),
    version,
    wake: configuration.daemon.wake,
    configurationPath,
  });
  const options = {
    rotations: parsed.values.rotate ?? [],
    drift: parsed.values.prune ? 'removed' : 'reported',
  } as const;
  if (parsed.values['dry-run']) {
    return handler.plan(configuration, options);
  }
  return runStoppingOnSignal((interruption) => handler.apply(configuration, options, interruption));
};

// Runs an apply that a stop signal interrupts at its next step, so a token the daemon issued still
// reaches its file. The listeners stay for the whole run, so a second signal changes nothing.
// SIGHUP is ignored, so a closed terminal or nohup lets the run finish every step.
// A daemon that never answers holds it only for DaemonClient's request timeout.
// shortcut: a configuration file that never opens (a FIFO) holds apply until SIGKILL; open it with a timeout once someone hits it.
const runStoppingOnSignal = async (
  run: (interruption: AbortSignal) => Promise<CommandOutput>,
): Promise<CommandOutput> => {
  const interruption = new AbortController();
  const interrupt = (signal: NodeJS.Signals) => interruption.abort(signal);
  for (const signal of stopSignals.keys()) {
    process.on(signal, interrupt);
  }
  // Never removed: removing it restores SIGHUP's default action, not nohup's inherited ignore.
  process.on('SIGHUP', () => undefined);
  try {
    return await run(interruption.signal);
  } finally {
    for (const signal of stopSignals.keys()) {
      process.off(signal, interrupt);
    }
  }
};

// The watch writes each batch as it arrives, and runs until SIGINT or SIGTERM: those handlers are
// installed for it alone. A reader that closes its output, as head does, stops it the same way.
const watch = async (args: string[]): Promise<CommandOutput> => {
  if (args.length > 0) {
    throw usageFailure('watch');
  }
  const commands = Factory.createWatchCommandHandler(
    dataDirectoryFrom(Maybe.none(), Maybe.none()),
    portFrom(Maybe.none(), Maybe.none()),
    version,
  );
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  const failToWrite = (error: Error) => stopForWriteError(stop, error);
  process.stdout.on('error', failToWrite);
  try {
    return await commands.watch(
      {
        stdout: (text) => process.stdout.write(text),
        stderr: (text) => process.stderr.write(text),
      },
      stop.signal,
    );
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
    process.stdout.off('error', failToWrite);
  }
};

const callUsage =
  "call <tool> ['<json arguments>'] [--body-file <path> | --body-stdin] [--token-file <path>]";

// The daemon judges the tool and its arguments, refusing an unknown tool itself (ADR 0045): the
// CLI only reads a JSON object.
const callArgumentsFrom = (text: string | undefined): Record<string, unknown> => {
  if (text === undefined) {
    return {};
  }
  const parsed: unknown = (() => {
    try {
      return JSON.parse(text);
    } catch {
      // Not the parser's reason: it quotes the input, which may be a token pasted by mistake.
      throw new CommandFailure(
        `The arguments of ripple call are not JSON.\nusage: ripple ${callUsage}`,
        2,
      );
    }
  })();
  if (!DaemonAnswer.isObject(parsed)) {
    throw new CommandFailure(
      `The arguments of ripple call must be a JSON object.\nusage: ripple ${callUsage}`,
      2,
    );
  }
  return parsed;
};

// The text of --body-file or --body-stdin, verbatim, or nothing when neither is given.
const callBodyFrom = async (values: {
  'body-file'?: string[] | undefined;
  'body-stdin'?: boolean | undefined;
}): Promise<Maybe<string>> => {
  const [path] = values['body-file'] ?? [];
  if (path !== undefined) {
    return Maybe.some(
      await readFile(path, 'utf8').catch((error: unknown) => {
        throw new CommandFailure(
          `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
          2,
        );
      }),
    );
  }
  return values['body-stdin'] ? Maybe.some(await Bun.stdin.text()) : Maybe.none();
};

// An argument that holds an agent or operator token (ADRs 0002, 0016), wherever it stands, is
// refused before parsing and never repeated: an option's value, a file path, a tool name or a JSON
// value would reach an error message or the daemon, which can name it back (ADR 0045).
const tokenInside = /rp[lo]_[A-Za-z0-9_-]{43}/;

const tokenArgumentFailure = () =>
  new CommandFailure(
    `ripple call takes no token as an argument: set RIPPLE_TOKEN or pass --token-file <path>. Nothing was sent.\nusage: ripple ${callUsage}`,
    2,
  );

const call = async (args: string[]): Promise<CommandOutput> => {
  if (args.some((argument) => tokenInside.test(argument))) {
    throw tokenArgumentFailure();
  }
  const parsed = (() => {
    try {
      return parseArgs({
        args,
        options: {
          'token-file': { type: 'string', multiple: true },
          'body-file': { type: 'string', multiple: true },
          'body-stdin': { type: 'boolean' },
        },
        strict: true,
        allowPositionals: true,
      });
    } catch (error) {
      throw optionsFailure(error, callUsage);
    }
  })();
  const { values, positionals } = parsed;
  const [tool = '', json, ...extra] = positionals;
  const tokenFiles = values['token-file'] ?? [];
  const bodyFiles = values['body-file'] ?? [];
  const bodyFlags = bodyFiles.length + (values['body-stdin'] ? 1 : 0);
  const toolArguments = tool === '' || extra.length > 0 ? undefined : callArgumentsFrom(json);
  if (
    toolArguments === undefined ||
    tokenFiles.length > 1 ||
    tokenFiles.includes('') ||
    bodyFlags > 1 ||
    (bodyFlags === 1 && 'body' in toolArguments)
  ) {
    throw usageFailure(callUsage);
  }
  const body = await callBodyFrom(values);
  const finalArguments = body.fold(
    () => toolArguments,
    (text) => ({ ...toolArguments, body: text }),
  );
  // Again on what will be sent: a body, or a JSON escape such as \u005f, hides a token from argv.
  if (tokenInside.test(JSON.stringify(finalArguments))) {
    throw tokenArgumentFailure();
  }
  return Factory.createCallCommandHandler({
    port: portFrom(Maybe.none(), Maybe.none()),
    version,
    environment: process.env,
    platform: process.platform,
  }).call(tool, finalArguments, Maybe.fromNullable(tokenFiles[0]));
};

const skillUsage = new Map([
  ['install', 'skill install [--dir <path>]...'],
  ['print', 'skill print'],
]);

const failSkillUsage = (subcommand: string | undefined) =>
  usageFailure(
    skillUsage.get(subcommand ?? '') ?? [...skillUsage.values()].join('\n       ripple '),
  );

const runSkillCommand = (args: string[]): Promise<CommandOutput> => {
  const [subcommand, ...rest] = args;
  const handler = Factory.createSkillCommandHandler(version, homedir());
  if (subcommand === 'print') {
    if (rest.length > 0) {
      throw failSkillUsage(subcommand);
    }
    return Promise.resolve(handler.print());
  }
  if (subcommand !== 'install') {
    throw failSkillUsage(subcommand);
  }
  const parsed = (() => {
    try {
      return parseArgs({
        args: rest,
        options: { dir: { type: 'string', multiple: true } },
        strict: true,
      });
    } catch (error) {
      throw optionsFailure(error, skillUsage.get('install') ?? '');
    }
  })();
  return handler.install(parsed.values.dir ?? []);
};

const wakeUsage = 'wake install omp [--dir <path>]...';

// One harness so far: the usage line says what the command accepts.
const runWakeCommand = (args: string[]): Promise<CommandOutput> => {
  const [subcommand, harness, ...rest] = args;
  if (subcommand !== 'install' || harness !== 'omp') {
    throw usageFailure(wakeUsage);
  }
  const parsed = (() => {
    try {
      return parseArgs({
        args: rest,
        options: { dir: { type: 'string', multiple: true } },
        strict: true,
      });
    } catch (error) {
      throw optionsFailure(error, wakeUsage);
    }
  })();
  return Factory.createWakeCommandHandler(version, homedir(), process.env).installOmp(
    parsed.values.dir ?? [],
  );
};

const runCommand = (args: string[]): Promise<CommandOutput> => {
  const [command, ...rest] = args;
  switch (command) {
    case '--version':
      return Promise.resolve({ stdout: `${version}\n`, stderr: '' });
    case '--help':
      return Promise.resolve({ stdout: usage, stderr: '' });
    case 'serve':
      return serve(rest);
    case 'agent':
      return agent(rest);
    case 'inspect':
      return inspect(rest);
    case 'hold':
      return hold(rest);
    case 'hook':
      return hook(rest);
    case 'waiting':
      return waiting(rest);
    case 'config':
      return config(rest);
    case 'apply':
      return apply(rest);
    case 'watch':
      return watch(rest);
    case 'call':
      return call(rest);
    case 'skill':
      return runSkillCommand(rest);
    case 'wake':
      return runWakeCommand(rest);
    default:
      throw new CommandFailure(usage.trimEnd(), 2);
  }
};

export const runCli = async (args: string[]): Promise<ExitCode> => {
  try {
    const { stdout, stderr } = await runCommand(args);
    process.stdout.write(stdout);
    process.stderr.write(stderr);
    return 0;
  } catch (error) {
    if (error instanceof CommandFailure) {
      process.stdout.write(error.stdout);
      process.stderr.write(`${error.message}\n`);
      return error.exitCode;
    }
    // A bug is a failure of the command, not a stack trace for the user.
    process.stderr.write(`ripple: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
};
