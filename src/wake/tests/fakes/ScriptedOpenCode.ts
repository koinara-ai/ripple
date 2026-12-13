import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type OpenCodeRequest = {
  method: string;
  path: string;
  types: string[];
  authorization: string | null;
  contentType: string | null;
  body: string;
  // The client's port: one per connection.
  port: number;
};

// What a scripted OpenCode does with a request it does not answer.
export const noAnswer = Symbol('no answer');

type Stream = { controller: ReadableStreamDefaultController<Uint8Array>; open: boolean };

const encoder = new TextEncoder();

// A scripted OpenCode service: a real HTTP server answering as OpenCode 2.5.1's server API does
// (docs/research/opencode-session-api-2026-12-12.md), with an event stream the test drives. A
// request to /api/event gets a stream, which sends server.connected unless the script says not
// to; any other request gets what `answer` returns. OpenCode itself is exercised by the real run
// (ADR 0037).
export const startScriptedOpenCode = (
  answer: (request: OpenCodeRequest) => Response | typeof noAnswer,
  options: { connected?: boolean; eventStatus?: number } = {},
) => {
  const requests: OpenCodeRequest[] = [];
  const streams: Stream[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    fetch: async (request, server) => {
      const url = new URL(request.url);
      const recorded = {
        method: request.method,
        path: url.pathname,
        types: url.searchParams.getAll('types'),
        authorization: request.headers.get('authorization'),
        contentType: request.headers.get('content-type'),
        body: await request.text(),
        port: server.requestIP(request)?.port ?? 0,
      };
      requests.push(recorded);
      if (url.pathname === '/api/event' && options.eventStatus !== undefined) {
        return json({ _tag: 'Refused' }, options.eventStatus);
      }
      if (url.pathname === '/api/event') {
        let own: Stream | undefined;
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              own = { controller, open: true };
              streams.push(own);
              if (options.connected ?? true) {
                send(own, sse({ id: 'evt_1', type: 'server.connected', data: {} }));
              }
            },
            // The client went away.
            cancel: () => {
              if (own) {
                own.open = false;
              }
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      }
      const answered = answer(recorded);
      // A request left unanswered until the client gives up or the server stops.
      return answered === noAnswer ? new Promise<Response>(() => {}) : answered;
    },
  });
  const send = (stream: Stream, text: string) => {
    if (stream.open) {
      try {
        stream.controller.enqueue(encoder.encode(text));
      } catch {
        stream.open = false;
      }
    }
  };
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    // Sends raw text, an event or a comment, to every open stream.
    push: (text: string) => {
      for (const stream of streams) {
        send(stream, text);
      }
    },
    endStreams: () => {
      for (const stream of streams.filter((each) => each.open)) {
        stream.open = false;
        stream.controller.close();
      }
    },
    streamsOpened: () => streams.length,
    pendingRequests: () => server.pendingRequests,
    openStreams: () => streams.filter((stream) => stream.open).length,
    stop: () => server.stop(true),
  };
};

export type ScriptedOpenCode = ReturnType<typeof startScriptedOpenCode>;

export const sse = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;

export const turnEnd = (sessionId: string, type = 'session.execution.succeeded') =>
  sse({ id: 'evt_2', type, data: { sessionID: sessionId } });

export const json = (body: unknown, status = 200) => Response.json(body, { status });

// A service of the given pid whose running sessions the test sets, with no permission or form
// pending, as OpenCode 2.5.1 answers.
export const answeringAs =
  (pid: number, running: ReadonlySet<string> = new Set()) =>
  (request: OpenCodeRequest): Response => {
    if (request.path === '/api/info') {
      return json({ version: '2.5.1', pid });
    }
    if (request.path === '/api/session/active') {
      return json({
        data: Object.fromEntries([...running].map((id) => [id, { type: 'running' }])),
      });
    }
    if (request.path.endsWith('/permission') || request.path.endsWith('/form')) {
      return json({ data: [] });
    }
    if (request.path.endsWith('/prompt')) {
      return json({ data: { id: 'msg_1', type: 'user' } });
    }
    return json({ _tag: 'NotFound' }, 404);
  };

export const promptsOf = (requests: OpenCodeRequest[]) =>
  requests
    .filter((request) => request.method === 'POST')
    .map((request) => ({ path: request.path, body: JSON.parse(request.body) as unknown }));

// Writes the service file OpenCode keeps under its state folder.
export const writeServiceFile = async (stateHome: string, info: unknown) => {
  await mkdir(join(stateHome, 'opencode'), { recursive: true });
  const path = join(stateHome, 'opencode', 'service.json');
  await writeFile(path, typeof info === 'string' ? info : JSON.stringify(info), { mode: 0o600 });
  return path;
};
