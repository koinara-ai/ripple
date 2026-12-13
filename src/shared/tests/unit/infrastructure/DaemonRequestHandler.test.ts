import { describe, expect, it, spyOn } from 'bun:test';
import type { Server } from 'bun';
import { DomainError } from '@/shared/domain/DomainError';
import {
  DaemonRequestHandler,
  type DaemonRoutes,
} from '@/shared/infrastructure/daemon/DaemonRequestHandler';

// Stub routes that record, in order, each step the handler takes for an /mcp request.
const createRoutes = (overrides: Partial<DaemonRoutes> = {}) => {
  const steps: string[] = [];
  const routes: DaemonRoutes = {
    authenticateAgent: async (token) => {
      steps.push(`authenticate ${token}`);
      return 'builder-1';
    },
    markAgentSeen: async (agentName) => {
      steps.push(`mark ${agentName} seen`);
    },
    serveMcp: async (_request, agentName) => {
      steps.push(`serve ${agentName}`);
      return Response.json({ served: agentName });
    },
    serveOperator: async () => new Response(null, { status: 204 }),
    closeMcp: async () => {},
    ...overrides,
  };
  return { steps, handler: new DaemonRequestHandler(routes) };
};

// The handler only turns off the idle timeout of the Bun server for an /mcp request.
const server = { timeout: () => {} } satisfies Pick<Server<undefined>, 'timeout'>;

// A Bun server that records each idle timeout the handler sets, in seconds.
const createTimeoutRecorder = () => {
  const timeouts: number[] = [];
  const recorder = {
    timeout: (_request: Request, seconds: number) => {
      timeouts.push(seconds);
    },
  } satisfies Pick<Server<undefined>, 'timeout'>;
  return { timeouts, recorder };
};

const mcpRequest = () =>
  new Request('http://127.0.0.1:7475/mcp', {
    method: 'POST',
    headers: { host: '127.0.0.1:7475', authorization: 'Bearer rpl_token' },
    body: '{}',
  });

const handle = (handler: DaemonRequestHandler) => handler.handle(mcpRequest(), server);

describe('The daemon request handler', () => {
  it('marks the authenticated agent seen before it serves the request', async () => {
    const { steps, handler } = createRoutes();

    const response = await handle(handler);

    expect(await response.json()).toEqual({ served: 'builder-1' });
    expect(steps).toEqual(['authenticate rpl_token', 'mark builder-1 seen', 'serve builder-1']);
  });

  it('marks no agent seen and serves nothing for a refused token', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);
    const { steps, handler } = createRoutes({
      authenticateAgent: async () => {
        throw DomainError.createNotFound('token_invalid', 'Ripple refused this agent token.');
      },
    });

    const response = await handle(handler);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { data: { code: 'token_invalid' } } });
    expect(steps).toEqual([]);
    log.mockRestore();
  });

  it('turns off the idle timeout of an authenticated request before serving it, so a wait can hold it open', async () => {
    const { steps, handler } = createRoutes();
    const request = mcpRequest();
    const recorder = {
      timeout: (timed: Request, seconds: number) => {
        steps.push(
          timed === request ? `idle timeout ${seconds}` : 'idle timeout of another request',
        );
      },
    } satisfies Pick<Server<undefined>, 'timeout'>;

    await handler.handle(request, recorder);

    expect(steps).toEqual([
      'authenticate rpl_token',
      'idle timeout 0',
      'mark builder-1 seen',
      'serve builder-1',
    ]);
  });

  it('lets an operator route keep its own request open, and keeps no operator request open itself', async () => {
    const { handler } = createRoutes({
      serveOperator: async (request, keepOpen) => {
        if (new URL(request.url).pathname === '/operator/holds/msg_x/release') {
          keepOpen(60);
        }
        return new Response(null, { status: 204 });
      },
    });
    const timed: string[] = [];
    const recorder = {
      timeout: (request: Request, seconds: number) => {
        timed.push(`${new URL(request.url).pathname} ${seconds}`);
      },
    } satisfies Pick<Server<undefined>, 'timeout'>;
    const operator = (path: string) =>
      new Request(`http://127.0.0.1:7475${path}`, {
        method: 'POST',
        headers: { host: '127.0.0.1:7475' },
      });

    await handler.handle(operator('/operator/holds/msg_x/release'), recorder);
    await handler.handle(operator('/operator/holds/msg_x/reject'), recorder);

    expect(timed).toEqual(['/operator/holds/msg_x/release 60']);
  });

  it('keeps the idle timeout of a request it refuses for its token', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);
    const { handler } = createRoutes({
      authenticateAgent: async () => {
        throw DomainError.createNotFound('token_invalid', 'Ripple refused this agent token.');
      },
    });
    const { timeouts, recorder } = createTimeoutRecorder();

    const response = await handler.handle(mcpRequest(), recorder);

    expect(response.status).toBe(401);
    expect(timeouts).toEqual([]);
    log.mockRestore();
  });

  it('keeps the idle timeout of a request with no token, authenticating nothing', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);
    const { steps, handler } = createRoutes();
    const { timeouts, recorder } = createTimeoutRecorder();
    const request = new Request('http://127.0.0.1:7475/mcp', {
      method: 'POST',
      headers: { host: '127.0.0.1:7475' },
      body: '{}',
    });

    const response = await handler.handle(request, recorder);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { data: { code: 'token_missing' } } });
    expect(steps).toEqual([]);
    expect(timeouts).toEqual([]);
    log.mockRestore();
  });

  it('fails the request with internal_error, serving nothing, when the agent cannot be marked seen', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);
    const { steps, handler } = createRoutes({
      markAgentSeen: async () => {
        throw new Error('the store is read-only');
      },
    });

    const response = await handle(handler);

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { data: { code: 'internal_error' } } });
    expect(steps).toEqual(['authenticate rpl_token']);
    log.mockRestore();
  });
});
