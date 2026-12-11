import type { HerdrClient, HerdrStatus } from './HerdrClient';
import type { HerdrHint } from './HerdrHints';

type Answer = { result?: Record<string, unknown>; error?: { code?: string; message?: string } };
type StatusEvent = { event?: string; data?: { pane_id?: string; agent_status?: HerdrStatus } };

// Herdr's API: newline-delimited JSON over its local Unix socket, one request per line, each
// answered by a line with the same id. A subscription keeps its connection open and pushes one
// event per line after the first answer (ADR 0022).
export class SocketHerdrClient implements HerdrClient {
  constructor(private readonly defaultSocket: string) {}

  async status(hint: HerdrHint): Promise<HerdrStatus> {
    const answer = await this.request(hint, 'pane.get', { pane_id: hint.pane });
    const pane = answer.result?.pane as { agent_status?: HerdrStatus } | undefined;
    return pane?.agent_status ?? 'unknown';
  }

  async prompt(hint: HerdrHint, text: string): Promise<void> {
    await this.request(hint, 'agent.prompt', { target: hint.pane, text });
  }

  // Reports each status change of the pane's agent until the returned function is called. A watch
  // that cannot connect reports nothing: the next news checks the status again.
  watch(hint: HerdrHint, onStatus: (status: HerdrStatus) => void): () => void {
    let closed = false;
    let end: () => void = () => undefined;
    let buffered = '';
    const subscription = {
      id: 'ripple-watch',
      method: 'events.subscribe',
      params: { subscriptions: [{ type: 'pane.agent_status_changed', pane_id: hint.pane }] },
    };
    Bun.connect({
      unix: this.socketOf(hint),
      socket: {
        open(socket) {
          end = () => socket.end();
          if (closed) {
            end();
            return;
          }
          socket.write(`${JSON.stringify(subscription)}\n`);
        },
        data(_socket, data) {
          buffered += data.toString();
          const lines = buffered.split('\n');
          buffered = lines.pop() ?? '';
          for (const line of lines.filter((part) => part !== '')) {
            const event = JSON.parse(line) as StatusEvent;
            const status = event.data?.agent_status;
            if (
              event.event === 'pane.agent_status_changed' &&
              event.data?.pane_id === hint.pane &&
              status
            ) {
              onStatus(status);
            }
          }
        },
      },
    }).catch(() => undefined);
    return () => {
      closed = true;
      end();
    };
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
    let buffered = '';
    Bun.connect({
      unix: this.socketOf(hint),
      socket: {
        open(socket) {
          socket.write(`${JSON.stringify({ id: 'ripple', method, params })}\n`);
        },
        data(socket, data) {
          buffered += data.toString();
          const end = buffered.indexOf('\n');
          if (end >= 0) {
            const answer = JSON.parse(buffered.slice(0, end)) as Answer;
            if (answer.error === undefined) {
              resolve(answer);
            } else {
              reject(new Error(`herdr ${method}: ${answer.error.code}: ${answer.error.message}`));
            }
            socket.end();
          }
        },
      },
    }).catch(reject);
    return promise;
  }
}
