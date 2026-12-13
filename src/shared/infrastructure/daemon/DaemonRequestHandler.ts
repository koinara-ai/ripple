import type { Server } from 'bun';
import { DomainError } from '@/shared/domain/DomainError';
import {
  answerInternalError,
  logRefusal,
  readBearerToken,
  refuseAgentCredential,
  refuseUntrustedCaller,
} from './requestRefusals';

// Every request passes Host, Origin, path and credential, in that order, before its body is read
// (ADR 0015). /mcp gets the agent's name and marks that agent seen before serving it (ADR 0023);
// /operator/ checks the operator token itself.

export type DaemonRoutes = {
  authenticateAgent: (token: string) => Promise<string>;
  markAgentSeen: (agentName: string) => Promise<void>;
  serveMcp: (request: Request, agentName: string, token: string) => Promise<Response>;
  // An operator route may keep its request open past the idle timeout, once its token is checked.
  serveOperator: (request: Request, keepOpen: (seconds: number) => void) => Promise<Response>;
  closeMcp: () => Promise<void>;
};

export class DaemonRequestHandler {
  constructor(private readonly routes: DaemonRoutes) {}

  // Of the Bun server, the handler uses only the idle timeout of one request.
  async handle(request: Request, server: Pick<Server<undefined>, 'timeout'>): Promise<Response> {
    const { pathname } = new URL(request.url);
    const refusal = refuseUntrustedCaller(request);
    if (refusal.isSome()) {
      return logRefusal(pathname, refusal.getOrThrow(), 'untrusted_caller');
    }
    if (pathname === '/mcp') {
      return this.serveAgent(request, pathname, server);
    }
    if (pathname.startsWith('/operator/')) {
      return this.routes.serveOperator(request, (seconds) => server.timeout(request, seconds));
    }
    return logRefusal(pathname, new Response(null, { status: 404 }), 'path_unknown');
  }

  close(): Promise<void> {
    return this.routes.closeMcp();
  }

  private async serveAgent(
    request: Request,
    pathname: string,
    server: Pick<Server<undefined>, 'timeout'>,
  ): Promise<Response> {
    const token = readBearerToken(request);
    if (token.isNone()) {
      return logRefusal(pathname, refuseAgentCredential('token_missing'), 'token_missing');
    }
    try {
      const agentName = await this.routes.authenticateAgent(token.getOrThrow());
      // A wait holds its request open; Bun's 10 s idle timeout would cut it (ADR 0003). A refused
      // request keeps that timeout, so its connection cannot stay open for good.
      server.timeout(request, 0);
      await this.routes.markAgentSeen(agentName);
      return await this.routes.serveMcp(request, agentName, token.getOrThrow());
    } catch (error) {
      const isRefusedToken = error instanceof DomainError && error.code === 'token_invalid';
      if (isRefusedToken) {
        return logRefusal(pathname, refuseAgentCredential('token_invalid'), 'token_invalid');
      }
      return answerInternalError(error);
    }
  }
}
