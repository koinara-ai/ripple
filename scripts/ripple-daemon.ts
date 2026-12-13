// A real `ripple serve` for the scripts that run real harness sessions against it (the real run and
// the skill evals): starting it on a free port, and calling its MCP tools as an agent.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import type { LiveProcesses } from './live-processes';

export const rippleEnvironment = (dataDirectory: string, port: number) => ({
  RIPPLE_DATA_DIR: dataDirectory,
  RIPPLE_PORT: String(port),
});

type DaemonLaunch = {
  binary: string;
  dataDirectory: string;
  live: LiveProcesses;
  graceMilliseconds?: number;
  // More of `ripple serve`'s arguments, and variables added to the parent's environment, or the
  // whole environment instead of the parent's.
  args?: string[];
  env?: Record<string, string>;
  environment?: Record<string, string>;
};

export const daemonEnvironment = (
  parent: Record<string, string | undefined>,
  launch: { env?: Record<string, string>; environment?: Record<string, string> },
) => launch.environment ?? { ...parent, ...launch.env };

// The port of a starting `ripple serve`, from the startup line on its stderr, and all it printed. It
// is refused when the daemon ends first, or stalls past the timeout.
export const servingPort = (stderr: ReadableStream<Uint8Array>, timeoutMilliseconds: number) => {
  const decoder = new TextDecoder();
  const ready = Promise.withResolvers<number>();
  let log = '';
  void (async () => {
    for await (const chunk of stderr) {
      log += decoder.decode(chunk, { stream: true });
      const match = /serving http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(log);
      if (match) {
        ready.resolve(Number(match[1]));
      }
    }
    ready.reject(new Error(`ripple serve exited before it was ready:\n${log}`));
  })();
  const timer = setTimeout(
    () =>
      ready.reject(
        new Error(`ripple serve was not ready within ${timeoutMilliseconds} ms:\n${log}`),
      ),
    timeoutMilliseconds,
  );
  return { port: ready.promise.finally(() => clearTimeout(timer)), log: () => log };
};

// A daemon on a free port. Its `stop` ends it, with SIGKILL if it does not end on SIGTERM within its
// grace, and forgets it; an interrupted run stops it through the registry. A run that began stopping
// starts none: a daemon killed at once could still print its ready line and pass for served (#340).
export const startDaemon = async (launch: DaemonLaunch) => {
  if (launch.live.isStopping()) {
    throw new Error('ripple serve was not started: the run is stopping');
  }
  const readyTimeoutMilliseconds = 30_000;
  const graceMilliseconds = launch.graceMilliseconds ?? 10_000;
  const daemon = Bun.spawn(
    [
      launch.binary,
      'serve',
      '--port',
      '0',
      '--data-dir',
      launch.dataDirectory,
      ...(launch.args ?? []),
    ],
    { env: daemonEnvironment(process.env, launch), stdout: 'ignore', stderr: 'pipe' },
  );
  // The grace timer is cleared once the daemon ends, so it never keeps a finished run alive.
  const end = async () => {
    daemon.kill('SIGTERM');
    const graceOver = Promise.withResolvers<'grace over'>();
    const timer = setTimeout(() => graceOver.resolve('grace over'), graceMilliseconds);
    const ended = await Promise.race([
      daemon.exited.then(() => 'ended' as const),
      graceOver.promise,
    ]);
    clearTimeout(timer);
    if (ended === 'grace over') {
      daemon.kill('SIGKILL');
      await daemon.exited;
    }
  };
  const forget = launch.live.track(end);
  const stop = async () => {
    await end();
    forget();
  };
  const serving = servingPort(daemon.stderr, readyTimeoutMilliseconds);
  try {
    return { port: await serving.port, log: serving.log, stop };
  } catch (error) {
    await stop();
    throw error;
  }
};

export const connect = async (url: string, token: string) => {
  const client = new Client({ name: 'ripple-scripts', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      fetch: fetchDirectly,
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
};

type ToolResult = {
  isError?: boolean | undefined;
  content?: unknown;
  structuredContent?: unknown;
};

export type ToolOutcome =
  | { kind: 'done'; content: Record<string, unknown> }
  | { kind: 'refused'; code: string; message: string };

const contentText = (content: unknown): string =>
  Array.isArray(content)
    ? content.map((item) => (typeof item?.text === 'string' ? item.text : '')).join('\n')
    : '';

const refusalCodeOf = (text: string): string => {
  try {
    const parsed = JSON.parse(text) as { error?: { code?: unknown } };
    return typeof parsed.error?.code === 'string' ? parsed.error.code : '';
  } catch {
    return '';
  }
};

// A refused call carries no structured content, only its error as text (ADR 0017).
export const toolOutcomeOf = (tool: string, result: ToolResult): ToolOutcome => {
  if (result.isError === true) {
    const text = contentText(result.content);
    return {
      kind: 'refused',
      code: refusalCodeOf(text),
      message: `the ripple tool ${tool} refused: ${text}`,
    };
  }
  return { kind: 'done', content: (result.structuredContent ?? {}) as Record<string, unknown> };
};

export class RefusedCall extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// A refused call throws, with its code, instead of passing for an empty result.
export const callTool = async (client: Client, name: string, args: Record<string, unknown>) => {
  const outcome = toolOutcomeOf(name, await client.callTool({ name, arguments: args }));
  if (outcome.kind === 'refused') {
    throw new RefusedCall(outcome.code, outcome.message);
  }
  return outcome.content;
};

type PageReader = (cursor?: string) => Promise<Record<string, unknown>>;

// A listing comes in pages: every page is read until no cursor is left, so no message goes uncounted.
export const listPages = async <Item>(readPage: PageReader, field: string) => {
  const items: Item[] = [];
  let cursor: string | undefined;
  do {
    const page = await readPage(cursor);
    items.push(...((page[field] ?? []) as Item[]));
    cursor = typeof page.next_cursor === 'string' ? page.next_cursor : undefined;
  } while (cursor !== undefined);
  return items;
};

export const pagesOf =
  (client: Client, tool: string, args: Record<string, unknown>): PageReader =>
  (cursor) =>
    callTool(client, tool, cursor === undefined ? args : { ...args, cursor });
