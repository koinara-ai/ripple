import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Socket } from 'bun';

export type HerdrRequest = { id: string; method: string; params: Record<string, unknown> };

// What a scripted Herdr does with a request it does not answer with a JSON object.
export const noAnswer = Symbol('no answer');
export const hangUp = Symbol('hang up');
export const rawLine = (line: string) => ({ rawLine: line });
// Text as it is, with no line feed after it.
export const rawText = (text: string) => ({ rawText: text });

// A scripted Herdr: newline-delimited JSON on a real Unix socket, answering as Herdr's API
// reference describes, and pushing events (a string as it is) to every connection on demand. Herdr itself is
// exercised by the real run (ADR 0022). Given a path, it starts there, as a restarted Herdr does.
export const startScriptedHerdr = (
  answer: (request: HerdrRequest) => unknown,
  path = join(tmpdir(), `herdr-${crypto.randomUUID().slice(0, 8)}.sock`),
) => {
  const requests: HerdrRequest[] = [];
  const clients = new Set<Socket>();
  let opened = 0;
  // What a socket has not taken yet: a long line goes out in pieces, as the socket drains.
  const unsent = new Map<Socket, string>();
  const send = (socket: Socket, text: string) => {
    const pending = (unsent.get(socket) ?? '') + text;
    unsent.set(socket, pending.slice(Math.max(socket.write(pending), 0)));
  };
  const server = Bun.listen({
    unix: path,
    socket: {
      open(socket) {
        opened++;
        clients.add(socket);
      },
      close(socket) {
        clients.delete(socket);
      },
      drain(socket) {
        send(socket, '');
      },
      data(socket, data) {
        for (const line of data
          .toString()
          .split('\n')
          .filter((part) => part !== '')) {
          const request = JSON.parse(line) as HerdrRequest;
          requests.push(request);
          const answered = answer(request);
          if (answered === hangUp) {
            socket.end();
          } else if (answered !== noAnswer) {
            const { rawLine: raw, rawText: text } = answered as {
              rawLine?: string;
              rawText?: string;
            };
            send(
              socket,
              text ?? `${raw ?? JSON.stringify({ id: request.id, ...(answered as object) })}\n`,
            );
          }
        }
      },
    },
  });
  const push = (event: unknown) => {
    for (const client of clients) {
      send(client, `${typeof event === 'string' ? event : JSON.stringify(event)}\n`);
    }
  };
  return {
    path,
    requests,
    push,
    openConnections: () => clients.size,
    connectionsOpened: () => opened,
    stop: () => server.stop(true),
  };
};

export type ScriptedHerdr = ReturnType<typeof startScriptedHerdr>;
