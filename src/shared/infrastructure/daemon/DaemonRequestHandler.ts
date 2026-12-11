import type { Server } from 'bun';
import { DomainError } from '../../domain/DomainError';
import { readBearerToken, refuseAgentCredential, refuseUntrustedCaller } from './requestRefusals';

// Every request passes Host, Origin, path and credential, in that order, before its body is read
// (ADR 0015). /mcp gets the agent's name; /operator/ checks the operator token itself.

export type DaemonRoutes = {
  authenticateAgent: (token: string) => Promise<string>;
  serveMcp: (request: Request, agentName: string) => Promise<Response>;
  serveOperator: (request: Request) => Promise<Response>;
};

export class DaemonRequestHandler {
  constructor(private readonly routes: DaemonRoutes) {}

  async handle(request: Request, server: Server<undefined>): Promise<Response> {
    const refusal = refuseUntrustedCaller(request);
    if (refusal.isSome()) {
      return refusal.getOrThrow();
    }
    const { pathname } = new URL(request.url);
    if (pathname === '/mcp') {
      // A wait holds its request open; Bun's 10 s idle timeout would cut it (ADR 0003).
      server.timeout(request, 0);
      return this.serveAgent(request);
    }
    if (pathname.startsWith('/operator/')) {
      return this.routes.serveOperator(request);
    }
    return new Response(null, { status: 404 });
  }

  private async serveAgent(request: Request): Promise<Response> {
    const token = readBearerToken(request);
    if (token.isNone()) {
      return refuseAgentCredential('token_missing');
    }
    try {
      const agentName = await this.routes.authenticateAgent(token.getOrThrow());
      return await this.routes.serveMcp(request, agentName);
    } catch (error) {
      if (error instanceof DomainError && error.code === 'token_invalid') {
        return refuseAgentCredential('token_invalid');
      }
      throw error;
    }
  }
}
