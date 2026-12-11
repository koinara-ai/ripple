import { readFile } from 'node:fs/promises';
import { Maybe } from '../../domain/Maybe';
import { OperatorToken } from '../daemon/OperatorToken';
import { CommandFailure } from './CommandFailure';

// The CLI reaches the daemon's operator API over HTTP with the operator token from the data
// directory and its own version (ADRs 0013, 0016, 0019). It turns transport failures into the
// operator's words; the daemon's refusals keep the daemon's message.

export type DaemonAnswer = { status: number; body: Record<string, unknown> };

type HttpMethod = 'GET' | 'POST';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export class DaemonClient {
  constructor(
    private readonly dataDirectory: string,
    private readonly port: number,
    private readonly version: string,
  ) {}

  async send(
    method: HttpMethod,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<DaemonAnswer> {
    const operatorToken = await this.readOperatorToken();
    const response = await this.request(method, path, operatorToken, body);
    const answer: unknown = await response.json().catch(() => undefined);
    if (!isRecord(answer)) {
      throw this.notRippleBody(response.status);
    }
    this.refuseOnError(response.status, answer);
    if (!response.ok) {
      throw this.notRippleBody(response.status);
    }
    return { status: response.status, body: answer };
  }

  readField(body: Record<string, unknown>, field: string): string {
    const value = body[field];
    if (typeof value !== 'string') {
      throw this.notRippleBody(200);
    }
    return value;
  }

  readNumber(body: Record<string, unknown>, field: string): number {
    const value = body[field];
    if (typeof value !== 'number') {
      throw this.notRippleBody(200);
    }
    return value;
  }

  readBoolean(body: Record<string, unknown>, field: string): boolean {
    const value = body[field];
    if (typeof value !== 'boolean') {
      throw this.notRippleBody(200);
    }
    return value;
  }

  readRecords(body: Record<string, unknown>, field: string): Record<string, unknown>[] {
    const value = body[field];
    if (!Array.isArray(value) || !value.every(isRecord)) {
      throw this.notRippleBody(200);
    }
    return value;
  }

  readOptionalField(body: Record<string, unknown>, field: string): Maybe<string> {
    return body[field] === undefined ? Maybe.none() : Maybe.some(this.readField(body, field));
  }

  readOptionalRecord(body: Record<string, unknown>, field: string): Maybe<Record<string, unknown>> {
    const value = body[field];
    if (value === undefined) {
      return Maybe.none();
    }
    if (!isRecord(value)) {
      throw this.notRippleBody(200);
    }
    return Maybe.some(value);
  }

  private notRippleBody(status: number): CommandFailure {
    return new CommandFailure(
      `The Ripple daemon at ${this.baseUrl()} answered HTTP ${status} without a Ripple body.`,
      1,
    );
  }

  private baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private async readOperatorToken(): Promise<string> {
    const path = OperatorToken.pathIn(this.dataDirectory);
    try {
      return (await readFile(path, 'utf8')).trim();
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
    body: Record<string, unknown> | undefined,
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
      });
    } catch {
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
    if (!isRecord(error)) {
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
