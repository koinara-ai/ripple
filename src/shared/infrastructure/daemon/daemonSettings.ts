import { posix, win32 } from 'node:path';
import type { Maybe } from '@/shared/domain/Maybe';

// ADR 0013: options first, then environment variables, then the per-OS defaults. ADR 0024 puts
// the configuration file's values between the environment variables and the defaults.
const defaultPort = 7475;
const highestPort = 65535;

type Environment = Record<string, string | undefined>;

// How the daemon wakes an idle agent: through Herdr (ADR 0022) or through the Claude Code session's
// inbox socket (ADR 0028).
export const wakes = ['herdr', 'claude-code'] as const;
export type Wake = (typeof wakes)[number];

export const isWake = (value: string): value is Wake => wakes.some((wake) => wake === value);

// The daemon's settings that a configuration file may hold (ADR 0024).
export type DaemonSettings = {
  readonly port: Maybe<number>;
  readonly dataDirectory: Maybe<string>;
  readonly wake: Maybe<Wake>;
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

const parsePort = (value: string): number => {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > highestPort) {
    throw new Error(`"${value}" is not a port: use a number from 0 to ${highestPort}`);
  }
  return port;
};

export const resolvePort = ({ option, configured, environment }: PortSources): number =>
  option.fold(
    () =>
      readSetting(environment.RIPPLE_PORT) === undefined
        ? configured.fold(
            () => defaultPort,
            (port) => port,
          )
        : parsePort(environment.RIPPLE_PORT ?? ''),
    parsePort,
  );
