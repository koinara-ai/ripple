import { posix, win32 } from 'node:path';
import type { Maybe } from '@/shared/domain/Maybe';

// ADR 0013: options first, then environment variables, then the per-OS defaults. ADR 0024 puts
// the configuration file's values between the environment variables and the defaults.
const defaultPort = 7475;
const highestPort = 65535;

type Environment = Record<string, string | undefined>;

// The ways the daemon can wake an idle agent: through Herdr (ADR 0022), through the Claude Code
// session's inbox socket (ADR 0028), through OpenCode's shared service (ADR 0037) or through a wake
// path inside the session that holds a news request (ADR 0044). The daemon binds a list of them,
// in order of precedence.
export const wakes = ['herdr', 'claude-code', 'opencode', 'in-session'] as const;
export type Wake = (typeof wakes)[number];

const isWake = (value: string): value is Wake => wakes.some((wake) => wake === value);

// The wake paths that repeated --wake flags give, in their order, refused in the words the
// configuration file's own refusals use.
export const parseWakes = (options: readonly string[]): readonly Wake[] =>
  options.map((option, index) => {
    if (!isWake(option)) {
      const quoted = wakes.map((wake) => `"${wake}"`);
      throw new Error(`--wake must be ${quoted.slice(0, -1).join(', ')} or ${quoted.at(-1)}.`);
    }
    if (options.indexOf(option) < index) {
      throw new Error(`--wake must not repeat "${option}".`);
    }
    return option;
  });

// The daemon's settings that a configuration file may hold (ADR 0024).
export type DaemonSettings = {
  readonly port: Maybe<number>;
  readonly dataDirectory: Maybe<string>;
  readonly wake: readonly Wake[];
};

type DataDirectorySources = {
  option: Maybe<string>;
  configured: Maybe<string>;
  environment: Environment;
  platform: NodeJS.Platform;
  homeDirectory: string;
};

type PortSources = {
  option: Maybe<string>;
  configured: Maybe<number>;
  environment: Environment;
};

// An empty variable counts as unset, and the XDG spec ignores a relative XDG_DATA_HOME.
const readSetting = (value: string | undefined): string | undefined =>
  value === '' ? undefined : value;

const readAbsoluteSetting = (value: string | undefined): string | undefined =>
  value !== undefined && posix.isAbsolute(value) ? value : undefined;

const defaultDataDirectory = ({
  environment,
  platform,
  homeDirectory,
}: DataDirectorySources): string => {
  if (platform === 'win32') {
    const localAppData =
      readSetting(environment.LOCALAPPDATA) ?? win32.join(homeDirectory, 'AppData', 'Local');
    return win32.join(localAppData, 'ripple');
  }
  const dataHome =
    readAbsoluteSetting(environment.XDG_DATA_HOME) ?? posix.join(homeDirectory, '.local', 'share');
  return posix.join(dataHome, 'ripple');
};

export const resolveDataDirectory = (sources: DataDirectorySources): string =>
  sources.option.fold(
    () =>
      readSetting(sources.environment.RIPPLE_DATA_DIR) ??
      sources.configured.fold(
        () => defaultDataDirectory(sources),
        (directory) => directory,
      ),
    (directory) => directory,
  );

const parsePort = (value: string, lowest: number): number => {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < lowest || port > highestPort) {
    throw new Error(`"${value}" is not a port: use a number from ${lowest} to ${highestPort}`);
  }
  return port;
};

export const resolvePort = ({ option, configured, environment }: PortSources): number =>
  option.fold(
    () => {
      const fromEnvironment = readSetting(environment.RIPPLE_PORT);
      return fromEnvironment === undefined
        ? configured.fold(
            () => defaultPort,
            (port) => port,
          )
        : parsePort(fromEnvironment, 1);
    },
    // Only `ripple serve` takes --port, and 0 asks the system for a free port.
    (value) => parsePort(value, 0),
  );
