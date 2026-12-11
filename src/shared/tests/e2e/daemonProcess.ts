import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { version } from '../../../../package.json' with { type: 'json' };

// End-to-end support: the real binary entry point as child processes, and real MCP SDK clients.

const entryPoint = join(import.meta.dir, '..', '..', '..', 'main.ts');
const startupLine = /serving (http:\/\/127\.0\.0\.1:(\d+)\/mcp) with data in (.+)$/m;

export type CommandResult = { stdout: string; stderr: string; exitCode: number };

export type RunningDaemon = {
  mcpUrl: string;
  port: number;
  dataDirectory: string;
  log: () => string;
  stop: () => Promise<number>;
};

export type ProtocolEra = 'modern' | 'legacy';

export const createDataDirectory = () => mkdtemp(join(tmpdir(), 'ripple-e2e-'));

export const runRipple = async (
  args: string[],
  environment: Record<string, string> = {},
  workingDirectory?: string,
): Promise<CommandResult> => {
  const child = Bun.spawn([process.execPath, entryPoint, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, ...environment },
    ...(workingDirectory === undefined ? {} : { cwd: workingDirectory }),
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
};

const collectText = (stream: ReadableStream<Uint8Array>, onText: (text: string) => void) => {
  const decoder = new TextDecoder();
  void (async () => {
    for await (const chunk of stream) {
      onText(decoder.decode(chunk, { stream: true }));
    }
  })();
};

// `ripple serve` until its startup line, failing if it exits first. By default it serves on a
// free port with a data directory of its own; `bare` starts it with only the given arguments,
// so that the environment or a configuration file decides them.
export const startDaemon = async (
  dataDirectory?: string,
  extra: { args?: string[]; environment?: Record<string, string>; bare?: boolean } = {},
): Promise<RunningDaemon> => {
  const settings = extra.bare
    ? []
    : ['--port', '0', '--data-dir', dataDirectory ?? (await createDataDirectory())];
  const child = Bun.spawn(
    [process.execPath, entryPoint, 'serve', ...settings, ...(extra.args ?? [])],
    {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, ...extra.environment },
    },
  );
  let log = '';
  const ready = Promise.withResolvers<RegExpMatchArray>();
  collectText(child.stderr, (text) => {
    log += text;
    const match = startupLine.exec(log);
    if (match) {
      ready.resolve(match);
    }
  });
  void child.exited.then((code) => ready.reject(new Error(`ripple serve exited ${code}: ${log}`)));
  const match = await ready.promise;
  return {
    mcpUrl: match[1] ?? '',
    port: Number(match[2]),
    dataDirectory: match[3] ?? '',
    log: () => log,
    stop: async () => {
      child.kill('SIGTERM');
      return child.exited;
    },
  };
};

// What the daemon does in answer to a client can show a moment later. This reads again, every
// 10 ms, until the reading settles or the deadline passes, and returns the last reading.
export const readOnceSettled = async <Reading>(
  read: () => Promise<Reading>,
  isSettled: (reading: Reading) => boolean,
  deadlineMs: number,
): Promise<Reading> => {
  const deadline = Date.now() + deadlineMs;
  let reading = await read();
  while (!isSettled(reading) && Date.now() < deadline) {
    await Bun.sleep(10);
    reading = await read();
  }
  return reading;
};

// The daemon's stderr reaches the test through a pipe, so a line it logged before answering can
// arrive after the answer. This waits for the line, for at most two seconds, and returns the log.
export const logOnceItShows = (daemon: RunningDaemon, line: string): Promise<string> =>
  readOnceSettled(
    async () => daemon.log(),
    (log) => log.includes(line),
    2_000,
  );

export const removeDataDirectory = (directory: string) =>
  rm(directory, { recursive: true, force: true });

export const operatorEnvironment = (daemon: RunningDaemon) => ({
  RIPPLE_DATA_DIR: daemon.dataDirectory,
  RIPPLE_PORT: String(daemon.port),
});

// A request to the operator API as the CLI sends it: the operator token and the same version.
export const callOperatorApi = async (
  daemon: RunningDaemon,
  method: 'GET' | 'POST',
  path: string,
) => {
  const operatorToken = (
    await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8')
  ).trim();
  const response = await fetch(daemon.mcpUrl.replace('/mcp', path), {
    method,
    headers: { authorization: `Bearer ${operatorToken}`, 'ripple-version': version },
  });
  return { status: response.status, body: await response.json() };
};

export const connectAgent = async (
  daemon: RunningDaemon,
  token: string,
  era: ProtocolEra,
  headers: Record<string, string> = {},
): Promise<Client> => {
  const client = new Client(
    { name: 'ripple-e2e', version: '0.0.0' },
    era === 'modern'
      ? { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      : { supportedProtocolVersions: ['2025-06-18'] },
  );
  const transport = new StreamableHTTPClientTransport(new URL(daemon.mcpUrl), {
    requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } },
  });
  await client.connect(transport);
  // With the tool list cached, the client checks every structured result against its tool's
  // outputSchema and throws on a mismatch (overview, How each part is tested).
  await client.listTools();
  return client;
};
