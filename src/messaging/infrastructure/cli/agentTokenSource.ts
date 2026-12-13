import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';

// Where `ripple call` takes its agent token from: --token-file, else RIPPLE_TOKEN (ADR 0045).
// Every check runs before any request, so a value that is not an agent token, the operator
// token included, is never sent; no message holds the token or the file's content.

const groupAndOtherBits = 0o077;
const tokenFileCapBytes = 1024;

export type TokenSources = {
  tokenFile: Maybe<string>;
  environment: Readonly<Record<string, string | undefined>>;
  platform: string;
};

// The permissions a file grants beyond its owner, in octal; Windows has no mode bits.
export const openMode = (mode: number, platform: string): Maybe<string> =>
  platform !== 'win32' && (mode & groupAndOtherBits) !== 0
    ? Maybe.some((mode & 0o777).toString(8))
    : Maybe.none();

const notAgentToken = (source: string) =>
  new CommandFailure(
    `${source} does not hold an agent token (rpl_ and 43 more characters): nothing was sent.`,
    2,
  );

const agentTokenOr = (text: string, source: string): string => {
  try {
    return AgentToken.create(text).toPrimitives();
  } catch {
    throw notAgentToken(source);
  }
};

// The token of a token file: the token alone, with at most one trailing newline.
export const agentTokenIn = (fileText: string, source: string): string =>
  agentTokenOr(fileText.replace(/\r?\n$/, ''), source);

// Opened without blocking, so a FIFO with no writer does not hold the command; its kind and size
// are judged before a byte is read, and its mode before its content.
const readTokenFile = async (path: string, platform: string): Promise<string> => {
  // Stryker disable next-line LogicalOperator: a blocking open holds Bun's JS thread itself, so only another process sees it: the e2e "refuses a FIFO without waiting for a writer" kills it by hand mutant
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(
    (error: unknown) => {
      throw new CommandFailure(
        `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
        1,
      );
    },
  );
  try {
    return await readOpenTokenFile(handle, path, platform);
  } finally {
    await handle.close();
  }
};

const readOpenTokenFile = async (handle: FileHandle, path: string, platform: string) => {
  const source = `The token file ${path}`;
  const stats = await handle.stat();
  if (!stats.isFile()) {
    throw new CommandFailure(`${source} is not a regular file: nothing was sent.`, 2);
  }
  if (stats.size > tokenFileCapBytes) {
    throw notAgentToken(source);
  }
  openMode(stats.mode, platform).fold(
    () => undefined,
    (octal) => {
      throw new CommandFailure(
        `${source} is open to other users (mode ${octal}). Run chmod 600 ${path}, then run the command again.`,
        1,
      );
    },
  );
  return agentTokenIn(await handle.readFile('utf8'), source);
};

// An empty RIPPLE_TOKEN counts as unset.
const environmentToken = (environment: TokenSources['environment']): string => {
  const variable = environment.RIPPLE_TOKEN ?? '';
  if (variable === '') {
    throw new CommandFailure(
      'ripple call needs an agent token: set RIPPLE_TOKEN or pass --token-file <path>.',
      2,
    );
  }
  return agentTokenOr(variable, 'RIPPLE_TOKEN');
};

export const readAgentToken = async ({
  tokenFile,
  environment,
  platform,
}: TokenSources): Promise<string> =>
  tokenFile.fold(
    async () => environmentToken(environment),
    (path) => readTokenFile(path, platform),
  );
