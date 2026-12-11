import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type HerdrRequest = { id: string; method: string; params: Record<string, unknown> };

// A scripted Herdr: newline-delimited JSON on a real Unix socket, answering as Herdr's API
// reference describes, and pushing events to every connection on demand. Herdr itself is
// exercised by the real run (ADR 0022).
export const startScriptedHerdr = (answer: (request: HerdrRequest) => unknown) => {
  const path = join(tmpdir(), `herdr-${crypto.randomUUID().slice(0, 8)}.sock`);
  const requests: HerdrRequest[] = [];
  const clients: { write: (line: string) => unknown }[] = [];
  const server = Bun.listen({
    unix: path,
    socket: {
      open(socket) {
        clients.push(socket);
      },
      data(socket, data) {
        for (const line of data
          .toString()
          .split('\n')
          .filter((part) => part !== '')) {
          const request = JSON.parse(line) as HerdrRequest;
          requests.push(request);
          socket.write(`${JSON.stringify({ id: request.id, ...(answer(request) as object) })}\n`);
        }
      },
    },
  });
  const push = (event: unknown) => {
    for (const client of clients) {
      client.write(`${JSON.stringify(event)}\n`);
    }
  };
  return { path, requests, push, stop: () => server.stop(true) };
};

export type ScriptedHerdr = ReturnType<typeof startScriptedHerdr>;
