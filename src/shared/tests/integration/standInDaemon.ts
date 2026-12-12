import { beforeEach } from 'bun:test';

// A stand-in for the daemon on a free loopback port, created in a describe block. The client opens
// a new connection for each request, and each leaves a socket in TIME_WAIT for about 30 s: a
// request loop that never ends, as a mutant makes one, filled the host's ephemeral ports in a
// second (#412). So past its budget of requests in one test, it refuses every request, which ends
// the loop.
export const serveStandInDaemon = (
  answer: (request: Request) => Response | Promise<Response>,
  budget = 100,
) => {
  let requests = 0;
  beforeEach(() => {
    requests = 0;
  });
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      requests += 1;
      if (requests > budget) {
        return Response.json(
          {
            error: {
              code: 'too_many_requests',
              message: `The stand-in daemon refused request ${requests}: more than ${budget} in one test, so a request loop never ended.`,
            },
          },
          { status: 429 },
        );
      }
      return answer(request);
    },
  });
};
