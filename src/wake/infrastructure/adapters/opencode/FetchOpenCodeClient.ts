import { Maybe } from '@/shared/domain/Maybe';
import {
  type OpenCodeClient,
  type OpenCodeService,
  OpenCodeSessionNotFound,
  type OpenCodeWatch,
} from './OpenCodeClient';
import { splitServerSentEvents } from './splitServerSentEvents';

type ServiceFile = { url: string; pid: number; password: string | undefined };

type Call = { method: 'GET' | 'POST'; path: string; body?: unknown };

export type FetchOpenCodeClientOptions = {
  // The bound of every call and of the stream's subscription.
  timeoutMs?: number;
  // How long the stream may stay silent: three of OpenCode's 15-second heartbeats.
  silenceMs?: number;
  // The most bytes an answer, or the stream's unfinished event, may hold.
  maxBytes?: number;
  // Runs a step after a wait, and returns how to cancel it.
  schedule?: (step: () => void, waitMs: number) => () => void;
  // Whether a pid is a live process of this OS user.
  isOwnProcess?: (pid: number) => boolean;
  // When a pid's process started, in milliseconds since the epoch, or undefined when unknown.
  startedAt?: (pid: number) => Promise<number | undefined>;
};

// A service file holds five short fields: anything larger is refused unread.
const serviceFileMaxBytes = 4_096;

// The hosts a pointer may go to: the shared service listens on the loopback interface.
const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]'];
const turnEndTypes = [
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const scheduleWithTimer = (step: () => void, waitMs: number) => {
  const timer = setTimeout(step, waitMs);
  return () => clearTimeout(timer);
};

// Signal 0 checks a process without touching it: ESRCH (gone) and EPERM (another user's) both fail.
const isOwnLiveProcess = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return true;
};

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// ps's lstart under LC_ALL=C and TZ=UTC, on macOS and Linux alike: "Wed Dec 23 22:27:49 2026".
const lstartForm = /^\w{3} (\w{3}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

// The start of a process, to the second, from ps; undefined when ps names none or fails.
const startedAtByPs = async (pid: number): Promise<number | undefined> => {
  const ps = Bun.spawn(['ps', '-o', 'lstart=', '-p', String(pid)], {
    env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' },
    stdin: 'ignore',
    stderr: 'ignore',
    timeout: 5_000,
  });
  const [text, code] = await Promise.all([new Response(ps.stdout).text(), ps.exited]);
  const match = lstartForm.exec(text.trim());
  if (code !== 0 || match === null) {
    return undefined;
  }
  const [, month, day, hours, minutes, seconds, year] = match;
  return Date.UTC(
    Number(year),
    months.indexOf(month as string),
    Number(day),
    Number(hours),
    Number(minutes),
    Number(seconds),
  );
};

// One server-sent event of OpenCode's stream: its JSON object, an empty one for a comment such as
// the heartbeat, or why it is refused.
const parseEvent = (event: string): Record<string, unknown> | string => {
  const lines = event
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n');
  if (lines === '') {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(lines);
  } catch {
    return 'an event is not JSON';
  }
  return isRecord(parsed) ? parsed : 'an event is not a JSON object';
};

// OpenCode's answer to any call about a deleted session: its SessionNotFoundError, tagged so.
// Stryker disable BlockStatement: an empty catch returns undefined, as falsy as false
const isSessionNotFound = (text: string): boolean => {
  try {
    const answer: unknown = JSON.parse(text);
    return isRecord(answer) && answer._tag === 'SessionNotFoundError';
  } catch {
    return false;
  }
};
// Stryker restore BlockStatement

// OpenCode's service file, an untrusted file: the fields Ripple uses, or why it is refused. Never
// names the password.
const parseServiceFile = (text: string): ServiceFile => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('opencode service file is not JSON');
  }
  if (!isRecord(parsed)) {
    throw new Error('opencode service file is not a JSON object');
  }
  const { url, pid, password } = parsed;
  if (typeof url !== 'string') {
    throw new Error('opencode service file has no url');
  }
  // Signal 0 to pid 0 would reach the daemon's own process group: a service is never pid 0.
  // Stryker disable next-line ConditionalExpression: Number.isInteger refuses every non-number; typeof narrows the type
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid < 1) {
    throw new Error('opencode service file has no valid pid');
  }
  if (password !== undefined && typeof password !== 'string') {
    throw new Error('opencode service file has a password that is not a string');
  }
  return { url, pid, password };
};

// Only a plain http URL on a loopback host is reached: a file that names any other is refused.
const loopbackUrl = (text: string): URL => {
  const url = URL.parse(text);
  if (
    url === null ||
    url.protocol !== 'http:' ||
    !loopbackHosts.includes(url.hostname) ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('opencode service file names a url that is not plain http on a loopback host');
  }
  return url;
};

// OpenCode 2.x's server API over HTTP (ADR 0037): the service named by its service file, read at
// each wake, Basic authentication with the file's password, and every call bounded in time and
// size. The password goes only to a service whose recorded pid is a live process of this user that
// started no later than the file, and only after that. Every fetch sends it, so none follows a redirect or takes a proxy (the proxy
// variables route even 127.0.0.1), none reuses a connection (one is kept per host and port, whoever
// holds the port now), and none prints itself (a verbose fetch prints every header). No error
// names the password or the header.
export class FetchOpenCodeClient implements OpenCodeClient {
  // How to end each call in flight and the stream, so that close() can end them all.
  private readonly inFlight = new Set<(cause: string) => void>();
  private readonly timeoutMs: number;
  private readonly silenceMs: number;
  private readonly maxBytes: number;
  private readonly schedule: (step: () => void, waitMs: number) => () => void;
  private readonly isOwnProcess: (pid: number) => boolean;
  private readonly startedAt: (pid: number) => Promise<number | undefined>;
  // The texts of service files found stale, never trusted again (a crashed service leaves its file).
  private readonly staleServiceFiles = new Set<string>();
  private closed = false;

  constructor(
    private readonly serviceFilePath: string,
    options: FetchOpenCodeClientOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.silenceMs = options.silenceMs ?? 45_000;
    this.maxBytes = options.maxBytes ?? 1_048_576;
    this.schedule = options.schedule ?? scheduleWithTimer;
    this.isOwnProcess = options.isOwnProcess ?? isOwnLiveProcess;
    this.startedAt = options.startedAt ?? startedAtByPs;
  }

  async service(): Promise<OpenCodeService> {
    const file = Bun.file(this.serviceFilePath);
    if (!(await file.exists())) {
      throw new Error('opencode service file not found');
    }
    if (file.size > serviceFileMaxBytes) {
      throw new Error(`opencode service file is over ${serviceFileMaxBytes} bytes`);
    }
    // Taken before the text: a rewrite in between can only make the start-time check stricter.
    const written = file.lastModified;
    const text = await file.text();
    const serviceFile = parseServiceFile(text);
    const url = loopbackUrl(serviceFile.url);
    // A file once found stale stays untrusted until it changes: its pid may later be reused.
    if (this.staleServiceFiles.has(text) || !this.isOwnProcess(serviceFile.pid)) {
      this.staleServiceFiles.add(text);
      throw new Error('opencode service file names a pid that is not a live process of this user');
    }
    // The service writes its file after it starts: a process that started later reuses a dead
    // service's pid. ps gives whole seconds, so a start in the file's own second passes.
    const started = await this.startedAt(serviceFile.pid);
    if (started === undefined || started > written) {
      this.staleServiceFiles.add(text);
      throw new Error('opencode service file names a pid whose process started after the file');
    }
    const service = {
      url,
      authorization:
        serviceFile.password === undefined
          ? undefined
          : `Basic ${Buffer.from(`opencode:${serviceFile.password}`).toString('base64')}`,
    };
    const answer = await this.call(service, { method: 'GET', path: '/api/info' });
    if (!isRecord(answer) || answer.pid !== serviceFile.pid) {
      throw new Error('opencode GET /api/info: the service answers another pid than its file');
    }
    return service;
  }

  async activeSessions(service: OpenCodeService): Promise<ReadonlySet<string>> {
    const path = '/api/session/active';
    const runningSessions = this.entriesOf(path, await this.call(service, { method: 'GET', path }));
    if (!isRecord(runningSessions)) {
      throw new Error(`opencode GET ${path}: data is not an object`);
    }
    return new Set(Object.keys(runningSessions));
  }

  async waitsOnPerson(service: OpenCodeService, session: string): Promise<boolean> {
    return (
      (await this.countOf(service, `/api/session/${session}/permission`)) > 0 ||
      (await this.countOf(service, `/api/session/${session}/form`)) > 0
    );
  }

  async prompt(service: OpenCodeService, session: string, text: string): Promise<void> {
    await this.call(service, {
      method: 'POST',
      path: `/api/session/${session}/prompt`,
      body: { text, delivery: 'queue' },
    });
  }

  watch(service: OpenCodeService, { onSubscribed, onTurnEnd, onEnd }: OpenCodeWatch): () => void {
    const url = new URL('/api/event', service.url);
    for (const type of turnEndTypes) {
      url.searchParams.append('types', type);
    }
    const controller = new AbortController();
    let subscribed = false;
    let cancelTimer = this.schedule(
      () => end(`no subscription within ${this.timeoutMs} ms`),
      this.timeoutMs,
    );
    const finish = () => {
      this.inFlight.delete(end);
      cancelTimer();
      controller.abort();
    };
    const end = (cause: string) => {
      if (this.inFlight.has(end)) {
        finish();
        onEnd(subscribed, `opencode GET /api/event: ${cause}`);
      }
    };
    const heard = () => {
      cancelTimer();
      cancelTimer = this.schedule(
        () => end(`no bytes within ${this.silenceMs} ms`),
        this.silenceMs,
      );
    };
    // One server-sent event; false when the stream must end.
    const take = (event: string): boolean => {
      // Events read in the same chunk as the unwatch report nothing.
      if (!this.inFlight.has(end)) {
        // Stryker disable next-line BooleanLiteral: an event skipped after the unwatch reports nothing either way
        return false;
      }
      const parsed = parseEvent(event);
      if (typeof parsed === 'string') {
        end(parsed);
        // Stryker disable next-line BooleanLiteral: after the end, the guard above skips every later event
        return false;
      }
      const session = isRecord(parsed.data) ? parsed.data.sessionID : undefined;
      if (parsed.type === 'server.connected' && !subscribed) {
        subscribed = true;
        heard();
        void onSubscribed();
      } else if (turnEndTypes.includes(String(parsed.type)) && typeof session === 'string') {
        void onTurnEnd(session);
      }
      return true;
    };
    const onBytes = () => {
      if (subscribed) {
        heard();
      }
    };
    this.inFlight.add(end);
    if (this.closed) {
      // After the caller holds the returned function, as a refused connection would be.
      queueMicrotask(() => end('the client is closed'));
      return finish;
    }
    this.readEvents({ url, service, signal: controller.signal, take, onBytes }).then(
      (cause) => cause.fold(() => undefined, end),
      (error: Error) => end(error.message),
    );
    return finish;
  }

  close(): void {
    this.closed = true;
    for (const end of [...this.inFlight]) {
      end('the client is closed');
    }
  }

  // Passes each server-sent event of the stream to take, until take refuses one: then it settles
  // with nothing, and otherwise with why the stream ended. onBytes hears every chunk.
  private async readEvents(stream: {
    url: URL;
    service: OpenCodeService;
    signal: AbortSignal;
    take: (event: string) => boolean;
    onBytes: () => void;
  }): Promise<Maybe<string>> {
    const { url, service, signal, take, onBytes } = stream;
    // Stryker disable next-line ObjectLiteral,StringLiteral: a fetch's method defaults to GET, and the path is only a label
    const response = await fetch(url, this.init(service, { method: 'GET', path: '' }, signal));
    // Stryker disable next-line ConditionalExpression: an ok answer to the stream always has a body
    if (!response.ok || response.body === null) {
      // Stryker disable next-line OptionalChaining: an answer to the stream always has a body
      await response.body?.cancel();
      return Maybe.some(`HTTP ${response.status}`);
    }
    const decoder = new TextDecoder();
    let unfinished = '';
    for await (const chunk of response.body) {
      onBytes();
      // Stryker disable next-line ObjectLiteral,BooleanLiteral: a multi-byte character split across chunks only becomes U+FFFD inside a JSON string, and Ripple reads only ASCII session ids and list lengths
      const split = splitServerSentEvents(unfinished, decoder.decode(chunk, { stream: true }));
      unfinished = split.rest;
      // Stryker disable next-line BlockStatement: after a refused event the stream has ended, and the guard skips the rest
      if (!split.events.every(take)) {
        return Maybe.none();
      }
      if (unfinished.length > this.maxBytes) {
        return Maybe.some(`an event is over ${this.maxBytes} bytes`);
      }
    }
    return Maybe.some('the stream closed');
  }

  private entriesOf(path: string, answer: unknown): unknown {
    if (!isRecord(answer)) {
      throw new Error(`opencode GET ${path}: the answer is not a JSON object`);
    }
    return answer.data;
  }

  private async countOf(service: OpenCodeService, path: string): Promise<number> {
    const requests = this.entriesOf(path, await this.call(service, { method: 'GET', path }));
    if (!Array.isArray(requests)) {
      throw new Error(`opencode GET ${path}: data is not a list`);
    }
    return requests.length;
  }

  private init(service: OpenCodeService, call: Call, signal: AbortSignal) {
    const headers: Record<string, string> = {};
    if (service.authorization !== undefined) {
      headers.authorization = service.authorization;
    }
    if (call.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    return {
      method: call.method,
      headers,
      signal,
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
      redirect: 'error',
      proxy: false,
      keepalive: false,
      verbose: false,
    } as RequestInit;
  }

  // An answer's text, read up to the byte cap.
  private async textOf(response: Response): Promise<string> {
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    // Stryker disable next-line ArrayDeclaration: every answer the client reads has a body
    for await (const chunk of response.body ?? []) {
      bytes += chunk.byteLength;
      if (bytes > this.maxBytes) {
        // Leaving the loop cancels the body.
        throw new Error(`the answer is over ${this.maxBytes} bytes`);
      }
      // Stryker disable next-line ObjectLiteral,BooleanLiteral: a multi-byte character split across chunks only becomes U+FFFD inside a JSON string, and Ripple reads only ASCII session ids and list lengths
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  }

  // One request, answered and read within the timeout: its JSON answer, or a failure that names
  // the method, the path and the status or cause.
  private async call(service: OpenCodeService, call: Call): Promise<unknown> {
    const label = `opencode ${call.method} ${call.path}`;
    if (this.closed) {
      throw new Error(`${label}: the client is closed`);
    }
    const controller = new AbortController();
    let failure: string | undefined;
    const end = (cause: string) => {
      failure = cause;
      controller.abort();
    };
    const cancelTimer = this.schedule(
      () => end(`no answer within ${this.timeoutMs} ms`),
      this.timeoutMs,
    );
    this.inFlight.add(end);
    try {
      const response = await fetch(
        new URL(call.path, service.url),
        this.init(service, call, controller.signal),
      );
      const text = await this.textOf(response);
      if (response.status === 404 && isSessionNotFound(text)) {
        throw new OpenCodeSessionNotFound(`${label}: session not found`);
      }
      if (!response.ok) {
        throw new Error(`${label}: HTTP ${response.status}`);
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`${label}: the answer is not JSON`);
      }
    } catch (error) {
      if (failure !== undefined) {
        throw new Error(`${label}: ${failure}`);
      }
      throw error instanceof Error && error.message.startsWith(label)
        ? error
        : new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      cancelTimer();
      // Stryker disable next-line CallExpression: a finished call's end does nothing; only the set would grow
      this.inFlight.delete(end);
    }
  }
}
