import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { tracked, trackedDirectory } from '@/shared/tests/spawnedChildren';
import { version } from '../../../../package.json' with { type: 'json' };
import { fetchDirectly } from './fetchDirectly';

// End-to-end support: the real binary entry point as child processes, and real MCP SDK clients.

export const entryPoint = join(import.meta.dir, '..', '..', '..', 'main.ts');
const startupLine = /serving (http:\/\/127\.0\.0\.1:(\d+)\/mcp) with data in (.+)$/m;

// Bun's 5 s test timeout fails a loaded machine's e2e cases falsely (#158), so every e2e file
// sets this default for itself (`setDefaultTimeout` is per file); unit tests keep the 5 s.
export const e2eTimeoutMs = 30_000;
const daemonStartTimeoutMs = 20_000;
// How long a test waits for a fact to show (a line, a state, a command's end) before it gives up:
// the wait ends the moment the fact shows, and stays under the e2e timeout.
export const settleDeadlineMs = 10_000;

export type CommandResult = { stdout: string; stderr: string; exitCode: number };

export type RunningDaemon = {
  mcpUrl: string;
  port: number;
  dataDirectory: string;
  pid: number;
  log: () => string;
  // SIGTERM unless the test names another stop signal.
  stop: (signal?: StopSignal) => Promise<number>;
  kill: () => void;
};

export type StopSignal = 'SIGINT' | 'SIGTERM' | 'SIGHUP';

export type ProtocolEra = 'modern' | 'legacy';

export const createDataDirectory = async () =>
  trackedDirectory(await mkdtemp(join(tmpdir(), 'ripple-e2e-')));

// A `ripple` command still running, so a test can signal it, and its result once it ends.
export const spawnRipple = (
  args: string[],
  environment: Record<string, string> = {},
  workingDirectory?: string,
) => {
  const child = tracked(
    Bun.spawn([process.execPath, entryPoint, ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, ...environment },
      ...(workingDirectory === undefined ? {} : { cwd: workingDirectory }),
    }),
  );
  const result: Promise<CommandResult> = Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]).then(([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode }));
  return { child, result };
};

export const runRipple = (
  args: string[],
  environment: Record<string, string> = {},
  workingDirectory?: string,
): Promise<CommandResult> => spawnRipple(args, environment, workingDirectory).result;

// Resolves once the stream has ended, or its reader was cancelled, and all of its text has been
// handed over.
const collectText = async (
  reader: { read: () => Promise<{ done: boolean; value?: Uint8Array | undefined }> },
  onText: (text: string) => void,
  decoder = new TextDecoder(),
): Promise<void> => {
  const chunk = await reader.read();
  if (chunk.done) {
    return;
  }
  onText(decoder.decode(chunk.value, { stream: true }));
  return collectText(reader, onText, decoder);
};

export type StreamingCommand = {
  stdout: () => string;
  stderr: () => string;
  // Waits until stdout or stderr holds the text, for at most settleDeadlineMs: less than a test's
  // timeout, so that its own message shows.
  waitFor: (text: string) => Promise<void>;
  kill: (signal: 'SIGINT' | 'SIGTERM') => void;
  // Stops reading stdout and closes it, as a reader such as head does once it has enough.
  closeStdout: () => Promise<void>;
  exited: Promise<number>;
};

// A command that keeps running, such as `ripple watch`: its output as it arrives, and a signal
// to stop it.
export const startRipple = (
  args: string[],
  environment: Record<string, string> = {},
): StreamingCommand => {
  const child = tracked(
    Bun.spawn([process.execPath, entryPoint, ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, ...environment },
    }),
  );
  const output = { stdout: '', stderr: '' };
  const stdout = child.stdout.getReader();
  const drained = Promise.all([
    collectText(stdout, (text) => {
      output.stdout += text;
    }),
    collectText(child.stderr.getReader(), (text) => {
      output.stderr += text;
    }),
  ]);
  return {
    stdout: () => output.stdout,
    stderr: () => output.stderr,
    waitFor: async (text) => {
      const deadline = Date.now() + settleDeadlineMs;
      while (!`${output.stdout}${output.stderr}`.includes(text)) {
        if (Date.now() > deadline) {
          throw new Error(
            `ripple ${args.join(' ')} never printed ${text}: ${JSON.stringify(output)}`,
          );
        }
        await Bun.sleep(10);
      }
    },
    kill: (signal) => child.kill(signal),
    closeStdout: () => stdout.cancel(),
    // Resolves with the exit code once all of the output has arrived.
    exited: Promise.all([child.exited, drained]).then(([exitCode]) => exitCode),
  };
};

// `ripple serve` until its startup line, failing if it exits first. By default it serves on a
// free port with a data directory of its own; `bare` starts it with only the given arguments,
// so that the environment or a configuration file decides them.
export const startDaemon = async (
  dataDirectory?: string,
  extra: {
    args?: string[];
    environment?: Record<string, string>;
    bare?: boolean;
    // Starts the daemon under this open-file limit; a shell sets the hard limit too, so Bun cannot raise it.
    limit?: number;
    // How long to wait for the startup line: under the e2e test timeout, so this message shows.
    startTimeoutMs?: number;
    // The folder it runs in: a test's own, so nothing it runs reaches the repository.
    cwd?: string;
    // A command that execs the daemon, such as nohup.
    prefix?: string[];
  } = {},
): Promise<RunningDaemon> => {
  const settings = extra.bare
    ? []
    : ['--port', '0', '--data-dir', dataDirectory ?? (await createDataDirectory())];
  const command = [
    ...(extra.prefix ?? []),
    process.execPath,
    entryPoint,
    'serve',
    ...settings,
    ...(extra.args ?? []),
  ];
  const child = tracked(
    Bun.spawn(
      extra.limit === undefined
        ? command
        : ['sh', '-c', 'ulimit -n "$0" && exec "$@"', String(extra.limit), ...command],
      {
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, ...extra.environment },
        ...(extra.cwd === undefined ? {} : { cwd: extra.cwd }),
      },
    ),
  );
  let log = '';
  const ready = Promise.withResolvers<RegExpMatchArray>();
  void collectText(child.stderr.getReader(), (text) => {
    log += text;
    const match = startupLine.exec(log);
    if (match) {
      ready.resolve(match);
    }
  });
  void child.exited.then((code) => ready.reject(new Error(`ripple serve exited ${code}: ${log}`)));
  const startTimeoutMs = extra.startTimeoutMs ?? daemonStartTimeoutMs;
  const timer = setTimeout(() => {
    child.kill('SIGKILL');
    ready.reject(new Error(`daemon did not start within ${startTimeoutMs} ms: ${log}`));
  }, startTimeoutMs);
  const match = await ready.promise.finally(() => clearTimeout(timer));
  return {
    mcpUrl: match[1] ?? '',
    port: Number(match[2]),
    dataDirectory: match[3] ?? '',
    pid: child.pid,
    log: () => log,
    stop: async (signal = 'SIGTERM') => {
      child.kill(signal);
      return child.exited;
    },
    kill: () => child.kill('SIGKILL'),
  };
};

// What the daemon does in answer to a client can show a moment later. This reads again, every
// 50 ms, until the reading settles or the deadline passes, and returns the last reading. Not
// faster: each read of a daemon is a new connection, held in TIME_WAIT for about 30 s (#412).
export const readOnceSettled = async <Reading>(
  read: () => Promise<Reading>,
  isSettled: (reading: Reading) => boolean,
  deadlineMs: number,
): Promise<Reading> => {
  const deadline = performance.now() + deadlineMs;
  let reading = await read();
  while (!isSettled(reading) && performance.now() < deadline) {
    await Bun.sleep(50);
    reading = await read();
  }
  return reading;
};

// The daemon's stderr reaches the test through a pipe, so a line it logged before answering can
// arrive after the answer. This waits for the line, for at most settleDeadlineMs, and returns the log.
export const logOnceItShows = (daemon: RunningDaemon, line: string): Promise<string> =>
  readOnceSettled(
    async () => daemon.log(),
    (log) => log.includes(line),
    settleDeadlineMs,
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
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: object,
) => {
  const { token: operatorToken } = OperatorToken.parseFile(
    await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8'),
  );
  const response = await fetchDirectly(daemon.mcpUrl.replace('/mcp', path), {
    method,
    headers: { authorization: `Bearer ${operatorToken}`, 'ripple-version': version },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
    fetch: fetchDirectly,
    requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } },
  });
  await client.connect(transport);
  // With the tool list cached, the client checks every structured result against its tool's
  // outputSchema and throws on a mismatch (overview, How each part is tested).
  await client.listTools();
  return client;
};
