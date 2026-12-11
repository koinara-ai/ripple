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
