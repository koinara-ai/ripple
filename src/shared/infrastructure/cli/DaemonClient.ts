import { readFile } from 'node:fs/promises';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { CommandFailure } from './CommandFailure';
import { DaemonAnswer } from './DaemonAnswer';

// The CLI reaches the daemon's operator API over HTTP with the operator token from the data
// directory and its own version (ADRs 0013, 0016, 0019). It turns transport failures into the
// operator's words; the daemon's refusals keep the daemon's message.

type HttpMethod = 'GET' | 'POST';

// A request with a signal stops when it aborts, whether the daemon answers or not.
type RequestOptions = { body?: Record<string, unknown>; signal?: AbortSignal | undefined };

export class DaemonClient {
  constructor(
    private readonly dataDirectory: string,
    private readonly port: number,
    private readonly version: string,
  ) {}

  async send(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {},
  ): Promise<DaemonAnswer> {
    const operatorToken = await this.readTokenIfRecordedForThisPort();
    const response = await this.request(method, path, operatorToken, options);
    const answer: unknown = await response.json().catch((error: unknown) => {
      if (options.signal?.aborted) {
        throw error;
      }
      return undefined;
    });
    if (!DaemonAnswer.isObject(answer)) {
      throw this.notRippleBody(response.status);
    }
    this.refuseOnError(response.status, answer);
    if (!response.ok) {
      throw this.notRippleBody(response.status);
    }
    return new DaemonAnswer(answer, { baseUrl: this.baseUrl(), status: response.status });
  }

  baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private notRippleBody(status: number): CommandFailure {
    return new CommandFailure(
      `The Ripple daemon at ${this.baseUrl()} answered HTTP ${status} without a Ripple body.`,
      1,
    );
  }

  // ADR 0016: the token goes only to the port its daemon recorded beside it, read with it at once.
  private async readTokenIfRecordedForThisPort(): Promise<string> {
    const { token, port: recorded } = OperatorToken.parseFile(await this.readOperatorTokenFile());
    if (recorded.isNone()) {
      throw new CommandFailure(
        `The Ripple daemon on ${this.dataDirectory} did not record its port: nothing was sent. Restart the daemon with this binary: stop ripple serve, then start it again.`,
        1,
      );
    }
    const port = recorded.getOrThrow();
    if (port !== this.port) {
      // A daemon cannot be restarted on port 0 and keep it, so that advice is left out.
      const restart = this.port === 0 ? '' : `, or restart the daemon on port ${this.port}`;
      throw new CommandFailure(
        `The Ripple daemon on ${this.dataDirectory} started on port ${port}, not ${this.port}: nothing was sent. Set RIPPLE_PORT=${port}${restart}.`,
        1,
      );
    }
    return token;
  }

  private async readOperatorTokenFile(): Promise<string> {
    const path = OperatorToken.pathIn(this.dataDirectory);
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new CommandFailure(
          `No Ripple daemon is running on ${this.dataDirectory}. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.`,
          3,
        );
      }
      throw new CommandFailure(`Cannot read ${path}: ${String(error)}`, 1);
    }
  }

  private async request(
    method: HttpMethod,
    path: string,
    operatorToken: string,
    { body, signal }: RequestOptions,
  ): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl()}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${operatorToken}`,
          'ripple-version': this.version,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: signal ?? null,
        // Bun's fetch honours any proxy environment variable even for 127.0.0.1: the daemon is reached directly.
        proxy: false,
        // A new connection each time: a reused one stays with whoever accepted it, whatever the file says.
        keepalive: false,
        // Never printed, whatever BUN_CONFIG_VERBOSE_FETCH says: the request carries the operator token.
        // Stryker disable next-line BooleanLiteral: Bun prints natively, which a spy on process.stderr cannot see (measured); the daemon e2e "prints no request" kills it by hand mutant
        verbose: false,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      throw new CommandFailure(
        `Cannot reach the Ripple daemon at ${this.baseUrl()}. Start it with ripple serve.`,
        3,
      );
    }
  }

  private refuseOnError(status: number, answer: Record<string, unknown>): void {
    if (status === 401) {
      throw new CommandFailure(
        `The Ripple daemon at ${this.baseUrl()} refused the operator token from ${this.dataDirectory}. It runs on another data directory: set RIPPLE_DATA_DIR and RIPPLE_PORT to match it.`,
        1,
      );
    }
    const { error } = answer;
    if (!DaemonAnswer.isObject(error)) {
      return;
    }
    if (error.code === 'version_mismatch') {
      throw new CommandFailure(
        `This ripple is ${this.version}, but the daemon at ${this.baseUrl()} runs ${String(error.daemon)}. Restart the daemon with this binary: stop ripple serve, then start it again.`,
        1,
      );
    }
    throw new CommandFailure(String(error.message), 1);
  }
}
