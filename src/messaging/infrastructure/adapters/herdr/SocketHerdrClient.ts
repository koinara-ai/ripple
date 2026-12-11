import type { HerdrClient, HerdrStatus } from './HerdrClient';
import type { HerdrHint } from './HerdrHints';

type Answer = { result?: Record<string, unknown>; error?: { code?: string; message?: string } };

// Herdr's API: newline-delimited JSON over its local Unix socket, one request per line, each
// answered by a line with the same id (ADR 0022).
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

  private request(
    hint: HerdrHint,
    method: string,
    params: Record<string, unknown>,
  ): Promise<Answer> {
    const { promise, resolve, reject } = Promise.withResolvers<Answer>();
    let buffered = '';
    Bun.connect({
      unix: hint.socket.isSome() ? hint.socket.getOrThrow() : this.defaultSocket,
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
