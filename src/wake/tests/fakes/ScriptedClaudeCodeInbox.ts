import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A scripted Claude Code inbox: a real Unix socket in a private temporary directory that keeps
// what each connection wrote until it half-closed, and answers nothing, as Claude Code's own inbox
// does. Like Claude Code, it closes its side once the writer half-closes; with closes: false it
// keeps it open instead. With reads: false it never reads, so a writer meets backpressure once the
// kernel buffer is full. With drops: true it destroys each connection once the first bytes of a
// line arrive. With probes: true it writes a newline to each connection every few milliseconds,
// so a writer that closes its own end is seen to close the connection: that fake answers. Claude
// Code itself is exercised by the real run (ADR 0028).
export const startScriptedClaudeCodeInbox = async ({
  closes = true,
  reads = true,
  drops = false,
  probes = false,
}: {
  closes?: boolean;
  reads?: boolean;
  drops?: boolean;
  probes?: boolean;
} = {}) => {
  const directory = mkdtempSync(join(tmpdir(), 'cc-'));
  const path = join(directory, 'inbox.sock');
  const posts: string[] = [];
  const open = new Set<Socket>();
  let connections = 0;
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    connections++;
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    let received = '';
    socket.on('data', (data) => {
      if (drops) {
        socket.destroy();
        return;
      }
      received += data.toString();
    });
    if (!reads) {
      socket.pause();
    }
    if (probes) {
      const probe = setInterval(() => socket.write('\n'), 5);
      socket.on('close', () => clearInterval(probe));
    }
    socket.on('end', () => {
      posts.push(received);
      if (closes) {
        socket.end();
      }
    });
    socket.on('error', () => undefined);
  });
  const listening = Promise.withResolvers<void>();
  server.listen(path, listening.resolve);
  await listening.promise;
  return {
    directory,
    path,
    posts,
    connections: () => connections,
    openConnections: () => open.size,
    stop: () => {
      for (const socket of open) {
        socket.destroy();
      }
      server.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
};

// The socket file of a Claude Code session that is gone: the process that listened on it was
// killed, so the file stays and nothing accepts a connection. Bun.listen().stop() would unlink it.
export const leaveDeadClaudeCodeInbox = async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cc-'));
  const path = join(directory, 'inbox.sock');
  const listener = Bun.spawn([
    process.execPath,
    '-e',
    `Bun.listen({ unix: ${JSON.stringify(path)}, socket: { data() {} } }); setInterval(() => {}, 1000);`,
  ]);
  for (let attempt = 0; attempt < 400 && !existsSync(path); attempt++) {
    await Bun.sleep(5);
  }
  listener.kill('SIGKILL');
  await listener.exited;
  return { path, stop: () => rmSync(directory, { recursive: true, force: true }) };
};

export type ScriptedClaudeCodeInbox = Awaited<ReturnType<typeof startScriptedClaudeCodeInbox>>;
