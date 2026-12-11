import { posix, win32 } from 'node:path';
import type { Maybe } from '../../domain/Maybe';

// ADR 0013: options first, then environment variables, then the per-OS defaults.
const defaultPort = 7475;
const highestPort = 65535;

type Environment = Record<string, string | undefined>;

type DataDirectorySources = {
  option: Maybe<string>;
  environment: Environment;
  platform: NodeJS.Platform;
  homeDirectory: string;
};

type PortSources = {
  option: Maybe<string>;
  environment: Environment;
};

const defaultDataDirectory = ({
  environment,
  platform,
  homeDirectory,
}: DataDirectorySources): string => {
  if (platform === 'win32') {
    return win32.join(
      environment.LOCALAPPDATA ?? win32.join(homeDirectory, 'AppData', 'Local'),
      'ripple',
    );
  }
  return posix.join(
    environment.XDG_DATA_HOME ?? posix.join(homeDirectory, '.local', 'share'),
    'ripple',
  );
};

export const resolveDataDirectory = (sources: DataDirectorySources): string =>
  sources.option.fold(
    () => sources.environment.RIPPLE_DATA_DIR ?? defaultDataDirectory(sources),
    (directory) => directory,
  );

const parsePort = (value: string): number => {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > highestPort) {
    throw new Error(`"${value}" is not a port: use a number from 0 to ${highestPort}`);
  }
  return port;
};

export const resolvePort = ({ option, environment }: PortSources): number =>
  option.fold(
    () =>
      environment.RIPPLE_PORT === undefined ? defaultPort : parsePort(environment.RIPPLE_PORT),
    parsePort,
  );
