import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { Socket } from 'bun';
import type { ClaudeCodeInbox } from './ClaudeCodeInbox';

type Options = { owner?: number; timeoutMs?: number };

// Claude Code's inbox socket (ADR 0028): one newline-delimited JSON line holding a user message,
// then a half-close. The socket answers nothing. Ripple posts as a peer, so it never sends the
// optional auth line, which would let it pass as the session's own child. The hint comes from an
// agent's own requests, so only a socket of the daemon's own OS user is trusted: Claude Code
// restricts its inbox to the user that runs the session.
export class SocketClaudeCodeInbox implements ClaudeCodeInbox {
  private readonly owner: number;
  private readonly timeoutMs: number;

  // Windows has no getuid, and its inbox needs the auth line Ripple never sends, so -1, a user
  // that owns nothing, refuses every socket there.
  // Stryker disable next-line OptionalChaining: getuid exists wherever the tests run
  constructor({ owner = process.getuid?.() ?? -1, timeoutMs = 2000 }: Options = {}) {
    this.owner = owner;
    this.timeoutMs = timeoutMs;
  }

  async post(socket: string, text: string): Promise<void> {
    if (!isAbsolute(socket)) {
      throw new Error(`refused ${socket}: it is not an absolute path`);
    }
    const entry = await lstat(socket).catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'ENOENT' ? new Error(`refused ${socket}: nothing is there`) : error;
    });
    if (!entry.isSocket()) {
      throw new Error(`refused ${socket}: it is not a socket`);
    }
    if (entry.uid !== this.owner) {
      throw new Error(`refused ${socket}: it is not owned by user ${this.owner}`);
    }
    await this.send(socket, text);
  }

  // Succeeds once the whole line is written and the connection ended: it never waits for Claude
  // Code to close its side, which nothing documents it does.
  private send(socket: string, text: string): Promise<void> {
    const line = Buffer.from(
      `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`,
    );
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    let connection: Socket | undefined;
    let written = 0;
    const timer = setTimeout(() => {
      reject(new Error(`timed out after ${this.timeoutMs} ms`));
      // Stryker disable next-line OptionalChaining: only a connect still pending at the timeout leaves it unset, and no test can hold one pending
      connection?.terminate();
    }, this.timeoutMs);
    const settle = (error?: Error) => {
      // Stryker disable next-line CallExpression: a late timer rejects a settled promise and ends an ended socket, which changes nothing
      clearTimeout(timer);
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    const flush = (open: Socket) => {
      // A closed socket takes nothing and returns -1; its close handler then reports it.
      written += Math.max(open.write(line, written, line.length - written), 0);
      if (written === line.length) {
        open.end();
        settle();
      }
    };
    Bun.connect({
      unix: socket,
      socket: {
        open(opened) {
          connection = opened;
          flush(opened);
        },
        drain: flush,
        close() {
          if (written < line.length) {
            settle(new Error('the inbox closed before it took the line'));
          }
        },
        // Stryker disable next-line all: a failed connect rejects Bun.connect instead, and no test can break an open socket mid-write
        error: (_socket, error) => settle(error),
      },
    }).catch((error: NodeJS.ErrnoException) =>
      settle(
        error.code === 'ECONNREFUSED'
          ? new Error(`refused ${socket}: it accepts no connection`)
          : error,
      ),
    );
    return promise;
  }
}
