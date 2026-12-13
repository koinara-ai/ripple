import type { Socket } from 'bun';
import type { HerdrClient, HerdrStatus, HerdrWatch } from './HerdrClient';
import type { HerdrHint } from './HerdrHints';

type Answer = {
  result?: Record<string, unknown>;
  error?: { code?: string; message?: string } | null;
};
type StatusEvent = { event?: string; data?: { pane_id?: string; agent_status?: string } };
type Message = Answer & StatusEvent;
type Call = { method: string; params: Record<string, unknown> };
type Listener = { onLine: (message: Message) => void; onFail: (cause: string) => void };

const knownStatuses = new Set<string | undefined>(['idle', 'working', 'blocked', 'done']);
// A status Herdr may add one day is unknown to us: it must not pass as one of ours.
const statusOf = (reported: string | undefined): HerdrStatus =>
  knownStatuses.has(reported) ? (reported as HerdrStatus) : 'unknown';

// A line of Herdr's as an object, or why it is not one.
const parse = (line: string): Message | string => {
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Message)
      : 'answer is not a JSON object';
  } catch {
    return 'answer is not JSON';
  }
};

// Herdr's API: newline-delimited JSON over its local Unix socket, one request per line, each
// answered by a line with the same id. A subscription keeps its connection open and pushes one
// event per line after the first answer (ADR 0022). A connection whose first answer does not come
// within the timeout, that closes or errors, or that receives a line that is not a JSON object,
// fails.
export class SocketHerdrClient implements HerdrClient {
  // How to fail each open exchange, so that close() can end them all.
  private readonly openExchanges = new Set<(cause: string) => void>();
  private closed = false;

  constructor(
    private readonly defaultSocket: string,
    private readonly timeoutMs = 5_000,
  ) {}

  async status(hint: HerdrHint): Promise<HerdrStatus> {
    const answer = await this.request(hint, 'pane.get', { pane_id: hint.pane });
    const pane = answer.result?.pane as { agent_status?: string } | undefined;
    return statusOf(pane?.agent_status);
  }

  async prompt(hint: HerdrHint, text: string): Promise<void> {
    await this.request(hint, 'agent.prompt', { target: hint.pane, text });
  }

  watch(hint: HerdrHint, { onStatus, onSubscribed, onEnd }: HerdrWatch): () => void {
    let subscribed = false;
    const finish = this.exchange(
      hint,
      {
        method: 'events.subscribe',
        params: { subscriptions: [{ type: 'pane.agent_status_changed', pane_id: hint.pane }] },
      },
      {
        onLine: (message) => {
          if (!subscribed) {
            subscribed = true;
            if (!message.error) {
              onSubscribed();
            } else {
              finish();
              onEnd();
            }
            return;
          }
          const status = message.data?.agent_status;
          if (
            message.event === 'pane.agent_status_changed' &&
            message.data?.pane_id === hint.pane &&
            status
          ) {
            onStatus(statusOf(status));
          }
        },
        onFail: onEnd,
      },
    );
    return finish;
  }

  close(): void {
    this.closed = true;
    for (const fail of [...this.openExchanges]) {
      fail('the client is closed');
    }
  }

  private socketOf(hint: HerdrHint): string {
    return hint.socket.isSome() ? hint.socket.getOrThrow() : this.defaultSocket;
  }

  private request(
    hint: HerdrHint,
    method: string,
    params: Record<string, unknown>,
  ): Promise<Answer> {
    const { promise, resolve, reject } = Promise.withResolvers<Answer>();
    const finish = this.exchange(
      hint,
      { method, params },
      {
        onLine: (answer) => {
          if (answer.error) {
            const { code = 'error', message = 'no message' } = answer.error;
            reject(new Error(`herdr ${method}: ${code}: ${message}`));
          } else {
            resolve(answer);
          }
          finish();
        },
        onFail: (cause) => reject(new Error(cause)),
      },
    );
    return promise;
  }

  // Sends one request on a connection of its own and passes Herdr's lines to onLine until the
  // returned function finishes it. A failure finishes it too, and reaches onFail once, naming the
  // method. Invariant: it ends exactly once, never synchronously inside the call, and leaves no
  // timer, socket or unheld promise behind.
  private exchange(hint: HerdrHint, { method, params }: Call, { onLine, onFail }: Listener) {
    let socket: Socket | undefined;
    let buffered = '';
    // One decoder per connection, so a character split across two reads is kept whole.
    const decoder = new TextDecoder();
    const timer = setTimeout(() => fail(`no answer within ${this.timeoutMs} ms`), this.timeoutMs);
    const finish = () => {
      this.openExchanges.delete(fail);
      clearTimeout(timer);
      socket?.end();
    };
    const fail = (cause: string) => {
      if (this.openExchanges.has(fail)) {
        finish();
        onFail(`herdr ${method}: ${cause}`);
      }
    };
    this.openExchanges.add(fail);
    if (this.closed) {
      // After the caller holds the returned function, as a failed connect would be.
      queueMicrotask(() => fail('the client is closed'));
      return finish;
    }
    // Promise.try: Bun.connect throws at once for an empty path, which must fail like the rest.
    Promise.try(() =>
      Bun.connect({
        unix: this.socketOf(hint),
        socket: {
          open: (opened) => {
            socket = opened;
            if (!this.openExchanges.has(fail)) {
              opened.end();
              return;
            }
            opened.write(`${JSON.stringify({ id: 'ripple', method, params })}\n`);
          },
          data: (_socket, data) => {
            buffered += decoder.decode(data, { stream: true });
            const lines = buffered.split('\n');
            // Stryker disable next-line StringLiteral: split gives at least one part, so pop never gives undefined
            buffered = lines.pop() ?? '';
            for (const line of lines.filter((part) => part !== '')) {
              if (!this.openExchanges.has(fail)) {
                return;
              }
              const message = parse(line);
              if (typeof message === 'string') {
                fail(message);
                return;
              }
              clearTimeout(timer);
              onLine(message);
            }
          },
          close: () => fail('closed without an answer'),
          // Keeps a throw in a handler out of uncaughtException, and ends the connection.
          error: (_socket, error) => fail(error.message),
        },
      }),
    ).catch((error: Error) => fail(error.message));
    return finish;
  }
}
