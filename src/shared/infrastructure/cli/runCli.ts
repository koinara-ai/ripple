import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { Maybe } from '@/shared/domain/Maybe';
import { resolveDataDirectory, resolvePort } from '@/shared/infrastructure/daemon/daemonSettings';
import { serveDaemon } from '@/shared/infrastructure/daemon/serveDaemon';
import { Factory } from '@/shared/infrastructure/factory';
import { version } from '../../../../package.json' with { type: 'json' };
import { CommandFailure, type CommandOutput, type ExitCode } from './CommandFailure';

// Reads the command line and runs one command. Results go to stdout, everything else to stderr,
// and the exit code follows ADR 0013: 0 done, 1 refused or failed, 2 usage error, 3 daemon unreachable.

const usage = `usage: ripple <command>

Commands:
  serve [--port <n>] [--data-dir <path>] [--wake herdr]   run the daemon in the foreground
  agent add <name>                         register an agent and print its token
  agent rotate <name>                      print a new token; the old one stops working
  agent remove <name>                      revoke an agent's token, keeping its messages
  agent list                               list the agents with their status
  inspect inbox <agent>                    list an agent's open messages, without content
  inspect message <id>                     show one message with its content and states
  skill install [--dir <path>]...          install the agent skill for the harnesses
  skill print                              print the agent skill
  --version                                print the version
  --help                                   print this help
`;

const usageFailure = (commandUsage: string) =>
  new CommandFailure(`usage: ripple ${commandUsage}`, 2);

const dataDirectoryFrom = (option: Maybe<string>) =>
  resolveDataDirectory({
    option,
    environment: process.env,
    platform: process.platform,
    homeDirectory: homedir(),
  });

const portFrom = (option: Maybe<string>) => {
  try {
    return resolvePort({ option, environment: process.env });
  } catch (error) {
    throw new CommandFailure(error instanceof Error ? error.message : String(error), 2);
  }
};

const serve = async (args: string[]): Promise<CommandOutput> => {
  const parsed = (() => {
    try {
      return parseArgs({
        args,
        options: {
          port: { type: 'string' },
          'data-dir': { type: 'string' },
          wake: { type: 'string' },
        },
        strict: true,
      });
    } catch {
      throw usageFailure(serveUsage);
    }
  })();
  const wake = Maybe.fromNullable(parsed.values.wake);
  if (wake.isSome() && wake.getOrThrow() !== 'herdr') {
    throw usageFailure(serveUsage);
  }
  const dataDirectory = dataDirectoryFrom(Maybe.fromNullable(parsed.values['data-dir']));
  const port = portFrom(Maybe.fromNullable(parsed.values.port));
  try {
    await serveDaemon({
      dataDirectory,
      port,
      version,
      createRequestHandler: (store, operatorToken) =>
        Factory.createDaemonRequestHandler(store, operatorToken, version, wake.isSome()),
    });
  } catch (error) {
    throw new CommandFailure(error instanceof Error ? error.message : String(error), 1);
  }
  return { stdout: '', stderr: '' };
};

const serveUsage = 'serve [--port <n>] [--data-dir <path>] [--wake herdr]';

const agentUsage = new Map([
  ['add', 'agent add <name>'],
  ['rotate', 'agent rotate <name>'],
  ['remove', 'agent remove <name>'],
  ['list', 'agent list'],
]);

const agentUsageFailure = (subcommand: string) =>
  usageFailure(agentUsage.get(subcommand) ?? [...agentUsage.values()].join('\n       ripple '));

const createAgentCommands = () =>
  Factory.createAgentCommandHandler(
    dataDirectoryFrom(Maybe.none()),
    portFrom(Maybe.none()),
    version,
  );

const agent = (args: string[]): Promise<CommandOutput> => {
  const [subcommand = '', ...operands] = args;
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

const inspectUsage = new Map([
  ['inbox', 'inspect inbox <agent>'],
  ['message', 'inspect message <id>'],
]);

const inspect = (args: string[]): Promise<CommandOutput> => {
  const [subcommand = '', operand, ...extra] = args;
  if (!inspectUsage.has(subcommand) || operand === undefined || extra.length > 0) {
    throw usageFailure(
      inspectUsage.get(subcommand) ?? [...inspectUsage.values()].join('\n       ripple '),
    );
  }
  const commands = Factory.createInspectCommandHandler(
    dataDirectoryFrom(Maybe.none()),
    portFrom(Maybe.none()),
    version,
  );
  return subcommand === 'inbox' ? commands.inspectInbox(operand) : commands.inspectMessage(operand);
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
    } catch {
      throw failSkillUsage(subcommand);
    }
  })();
  return handler.install(parsed.values.dir ?? []);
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
    case 'skill':
      return runSkillCommand(rest);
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
      process.stderr.write(`${error.message}\n`);
      return error.exitCode;
    }
    throw error;
  }
};
