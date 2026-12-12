import { chmod, mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { version } from '../../package.json' with { type: 'json' };
import { endGroup } from '../headless-harnesses';
import { daemonGraceMilliseconds, track } from './children';
import { countDescriptors, type DaemonSample, parseProcessLine } from './resources';
import { serveCommand } from './serve-command';

// The daemon under load: the compiled binary as a child process, its operator API, and samples of
// its process and store taken from outside, as an operator would see them.

export type Daemon = {
  pid: number;
  port: number;
  mcpUrl: string;
  dataDirectory: string;
  log: () => string;
  stop: () => Promise<{ exitCode: number; milliseconds: number; killed: boolean }>;
};

const startupLine = /serving (http:\/\/127\.0\.0\.1:(\d+)\/mcp) with data in /;

const collect = (stream: ReadableStream<Uint8Array>, onText: (text: string) => void) => {
  const decoder = new TextDecoder();
  void (async () => {
    for await (const chunk of stream) {
      onText(decoder.decode(chunk, { stream: true }));
    }
  })();
};

export const startDaemon = async (settings: {
  binary: string;
  dataDirectory: string;
  fileDescriptorLimit: number | undefined;
  fileDescriptorSoftLimit: number | undefined;
}): Promise<Daemon> => {
  await mkdir(settings.dataDirectory, { recursive: true });
  await chmod(settings.dataDirectory, 0o700);
  const serve = [settings.binary, 'serve', '--port', '0', '--data-dir', settings.dataDirectory];
  const command = serveCommand(serve, {
    softAndHard: settings.fileDescriptorLimit,
    softOnly: settings.fileDescriptorSoftLimit,
  });
  // Under cleanup from the moment it starts, before its run exists (children.ts).
  const child: Subprocess<'ignore', 'ignore', 'pipe'> = track(
    Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe', detached: true }),
    daemonGraceMilliseconds,
  );
  let log = '';
  const ready = Promise.withResolvers<RegExpExecArray>();
  collect(child.stderr, (text) => {
    log += text;
    const match = startupLine.exec(log);
    if (match) {
      ready.resolve(match);
    }
  });
  void child.exited.then((code) => ready.reject(new Error(`ripple serve exited ${code}: ${log}`)));
  const match = await ready.promise;
  return {
    pid: child.pid,
    port: Number(match[2]),
    mcpUrl: match[1] ?? '',
    dataDirectory: settings.dataDirectory,
    log: () => log,
    stop: async () => {
      const started = performance.now();
      await endGroup(child.pid, daemonGraceMilliseconds);
      const exitCode = await child.exited;
      return {
        exitCode,
        milliseconds: performance.now() - started,
        killed: child.signalCode === 'SIGKILL',
      };
    },
  };
};

const operatorToken = async (daemon: Daemon) =>
  OperatorToken.parseFile(await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8'))
    .token;

export const callOperator = async (
  daemon: Daemon,
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<{ status: number; body: Record<string, unknown> }> => {
  const response = await fetch(daemon.mcpUrl.replace('/mcp', path), {
    proxy: false,
    keepalive: false,
    verbose: false,
    method,
    headers: {
      authorization: `Bearer ${await operatorToken(daemon)}`,
      'ripple-version': version,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

export const addAgent = async (daemon: Daemon, name: string): Promise<string> => {
  const answer = await callOperator(daemon, 'POST', '/operator/agents', { name });
  if (answer.status !== 201 || typeof answer.body.token !== 'string') {
    throw new Error(`could not add ${name}: ${answer.status} ${JSON.stringify(answer.body)}`);
  }
  return answer.body.token;
};

// Registers agents a few at a time: the operator API is the CLI's path, not a bulk import.
export const addAgents = async (daemon: Daemon, names: string[]) => {
  const tokens: Record<string, string> = {};
  const concurrency = 16;
  for (let start = 0; start < names.length; start += concurrency) {
    const slice = names.slice(start, start + concurrency);
    const added = await Promise.all(slice.map((name) => addAgent(daemon, name)));
    slice.forEach((name, index) => {
      tokens[name] = added[index] ?? '';
    });
  }
  return tokens;
};

const readCommandOutput = async (command: string[]) => {
  const child = Bun.spawn(command, { stdout: 'pipe', stderr: 'ignore' });
  const [text] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return text;
};

const fileSize = async (path: string) => (await stat(path).catch(() => ({ size: 0 }))).size;

const megabytes = (bytes: number) => bytes / 1_048_576;

export const countFileDescriptors = async (pid: number): Promise<number | undefined> =>
  countDescriptors(await readCommandOutput(['lsof', '-n', '-P', '-p', String(pid), '-F', 'f']));

// The CPU time and its moment are read together: lsof, which runs beside ps, takes 40 to 50 ms,
// and a sample stamped after it would credit that CPU to less wall time.
const readProcess = async (pid: number) => {
  const line = await readCommandOutput(['ps', '-o', 'rss=,time=', '-p', String(pid)]);
  return { at: Date.now(), ...parseProcessLine(line) };
};

const sample = async (
  daemon: Daemon,
  descriptors: Promise<number | undefined>,
): Promise<DaemonSample> => {
  const [process, fileDescriptors, store, wal] = await Promise.all([
    readProcess(daemon.pid),
    descriptors,
    fileSize(join(daemon.dataDirectory, 'ripple.db')),
    fileSize(join(daemon.dataDirectory, 'ripple.db-wal')),
  ]);
  return {
    ...process,
    fileDescriptors,
    storeMegabytes: megabytes(store),
    walMegabytes: megabytes(wal),
  };
};

export const sampleDaemon = (daemon: Daemon) => sample(daemon, Promise.resolve(undefined));

export const sampleDaemonWithDescriptors = (daemon: Daemon) =>
  sample(daemon, countFileDescriptors(daemon.pid));

// Samples the daemon on an interval; file descriptors every fifth sample, since lsof is slow.
export const startSampling = (daemon: Daemon, intervalMilliseconds: number) => {
  const samples: DaemonSample[] = [];
  let tick = 0;
  let stopped = false;
  const loop = (async () => {
    while (!stopped) {
      const taken = await (tick % 5 === 0
        ? sampleDaemonWithDescriptors(daemon)
        : sampleDaemon(daemon)
      ).catch(() => undefined);
      if (taken !== undefined && taken.rssMegabytes > 0) {
        samples.push(taken);
      }
      tick += 1;
      await Bun.sleep(intervalMilliseconds);
    }
  })();
  return {
    stop: async (): Promise<DaemonSample[]> => {
      stopped = true;
      await loop;
      return [...samples];
    },
  };
};
