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
// (ADR 0015). /mcp gets the agent's name; /operator/ checks the operator token itself.

export type DaemonRoutes = {
  authenticateAgent: (token: string) => Promise<string>;
  serveMcp: (request: Request, agentName: string, token: string) => Promise<Response>;
  serveOperator: (request: Request) => Promise<Response>;
  closeMcp: () => Promise<void>;
};

export class DaemonRequestHandler {
  constructor(private readonly routes: DaemonRoutes) {}

  async handle(request: Request, server: Server<undefined>): Promise<Response> {
    const { pathname } = new URL(request.url);
    const refusal = refuseUntrustedCaller(request);
    if (refusal.isSome()) {
      return logRefusal(pathname, refusal.getOrThrow(), 'untrusted_caller');
    }
    if (pathname === '/mcp') {
      // A wait holds its request open; Bun's 10 s idle timeout would cut it (ADR 0003).
      server.timeout(request, 0);
      return this.serveAgent(request, pathname);
    }
    if (pathname.startsWith('/operator/')) {
      return this.routes.serveOperator(request);
    }
    return logRefusal(pathname, new Response(null, { status: 404 }), 'path_unknown');
  }

  close(): Promise<void> {
    return this.routes.closeMcp();
  }

  private async serveAgent(request: Request, pathname: string): Promise<Response> {
    const token = readBearerToken(request);
    if (token.isNone()) {
      return logRefusal(pathname, refuseAgentCredential('token_missing'), 'token_missing');
    }
    try {
      const agentName = await this.routes.authenticateAgent(token.getOrThrow());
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
