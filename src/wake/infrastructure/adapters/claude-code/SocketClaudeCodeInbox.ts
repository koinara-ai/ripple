import type { Socket } from 'bun';
import { checkOwnSocket } from '@/wake/infrastructure/checkOwnSocket';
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
  // How to fail each post in flight, so that close() can end them all.
  private readonly openPosts = new Set<(error: Error) => void>();
  private closed = false;

  // Windows has no getuid, and its inbox needs the auth line Ripple never sends, so -1, a user
  // that owns nothing, refuses every socket there.
  // Stryker disable next-line OptionalChaining: getuid exists wherever the tests run
  constructor({ owner = process.getuid?.() ?? -1, timeoutMs = 2000 }: Options = {}) {
    this.owner = owner;
    this.timeoutMs = timeoutMs;
  }

  async post(socket: string, text: string, wanted: () => boolean): Promise<void> {
    await checkOwnSocket(socket, this.owner);
    // Asked after the checks, which saves the connect when the route forgot the agent meanwhile,
    // and again in the socket's open, right before the write.
    if (!wanted()) {
      return;
    }
    // After the checks, so a close while they ran still connects to nothing.
    if (this.closed) {
      throw new Error('the inbox is closed');
    }
    await this.send(socket, text, wanted);
  }

  close(): void {
    this.closed = true;
    for (const fail of [...this.openPosts]) {
      fail(new Error('the inbox is closed'));
    }
  }

  // Succeeds once the whole line is written and the connection ended: it never waits for Claude
  // Code to close its side, which nothing documents it does.
  private send(socket: string, text: string, wanted: () => boolean): Promise<void> {
    const line = Buffer.from(
      `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`,
    );
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    let connection: Socket | undefined;
    let written = 0;
    const fail = (error: Error) => {
      settle(error);
      // Stryker disable next-line OptionalChaining: only a connect still pending at the timeout or the close leaves it unset, and no test can hold one pending
      connection?.terminate();
    };
    const timer = setTimeout(
      () => fail(new Error(`timed out after ${this.timeoutMs} ms`)),
      this.timeoutMs,
    );
    const settle = (error?: Error) => {
      // Stryker disable next-line CallExpression: it only keeps the set from growing; close() would then fail a settled promise and end an ended socket, which changes nothing (hand mutant: the inbox's integration tests pass)
      this.openPosts.delete(fail);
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
    this.openPosts.add(fail);
    Bun.connect({
      unix: socket,
      socket: {
        open: (opened) => {
          connection = opened;
          // Stryker disable all: only a connect still pending at the timeout or the close gets here, and no test can hold one pending
          if (!this.openPosts.has(fail)) {
            opened.terminate();
            return;
          }
          // Stryker restore all
          // Right before the write: forgotten while the connect was pending, it posts nothing.
          // Settled before the end, so the close that follows finds a settled post.
          if (!wanted()) {
            settle();
            opened.end();
            return;
          }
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
