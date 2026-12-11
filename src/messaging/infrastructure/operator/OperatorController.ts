import type { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import type { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import type { ListInboxUseCase } from '@/messaging/application/ListInboxUseCase';
import type { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import type { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import type { ShowMessageUseCase } from '@/messaging/application/ShowMessageUseCase';
import { DomainError, type RefusalCode } from '@/shared/domain/DomainError';
import type { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import {
  logRefusal,
  readBearerToken,
  refuseOperatorCredential,
} from '@/shared/infrastructure/daemon/requestRefusals';

// The operator API under /operator/ (ADR 0013): token, then version, then route (ADR 0019).
// Every answer after the token check carries the daemon's version.

export type OperatorUseCases = {
  addAgent: AddAgentUseCase;
  listAgents: ListAgentsUseCase;
  rotateAgentToken: RotateAgentTokenUseCase;
  removeAgent: RemoveAgentUseCase;
  listInbox: ListInboxUseCase;
  showMessage: ShowMessageUseCase;
};

type Route = {
  method: 'GET' | 'POST';
  path: RegExp;
  answer: (request: Request, segments: string[]) => Promise<Response>;
};

const errorResponse = (status: number, error: Record<string, unknown>) =>
  Response.json({ error }, { status });

// A malformed escape stays as sent: no agent or message has such a name, so the route refuses it.
const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export class OperatorController {
  private readonly routes: Route[] = [
    {
      method: 'POST',
      path: /^\/operator\/agents$/,
      answer: (request) => this.registerAgent(request),
    },
    { method: 'GET', path: /^\/operator\/agents$/, answer: () => this.listAgents() },
    {
      method: 'POST',
      path: /^\/operator\/agents\/([^/]+)\/rotate$/,
      answer: (_request, [name = '']) => this.rotateAgentToken(name),
    },
    {
      method: 'POST',
      path: /^\/operator\/agents\/([^/]+)\/remove$/,
      answer: async (_request, [name = '']) =>
        Response.json(await this.useCases.removeAgent.execute(name)),
    },
    {
      method: 'GET',
      path: /^\/operator\/agents\/([^/]+)\/inbox$/,
      answer: (request, [name = '']) => this.listInbox(request, name),
    },
    {
      method: 'GET',
      path: /^\/operator\/messages\/([^/]+)$/,
      answer: async (_request, [id = '']) =>
        Response.json(await this.useCases.showMessage.execute(id)),
    },
  ];

  constructor(
    private readonly operatorToken: OperatorToken,
    private readonly version: string,
    private readonly useCases: OperatorUseCases,
  ) {}

  async handle(request: Request): Promise<Response> {
    const presented = readBearerToken(request);
    const { pathname } = new URL(request.url);
    if (presented.isNone()) {
      return logRefusal(pathname, refuseOperatorCredential('token_missing'), 'token_missing');
    }
    if (!this.operatorToken.matches(presented.getOrThrow())) {
      return logRefusal(pathname, refuseOperatorCredential('token_invalid'), 'token_invalid');
    }
    const response = await this.answer(request);
    response.headers.set('ripple-version', this.version);
    return response;
  }

  private async answer(request: Request): Promise<Response> {
    const clientVersion = request.headers.get('ripple-version');
    if (clientVersion !== this.version) {
      return errorResponse(409, {
        code: 'version_mismatch',
        message: `This daemon runs Ripple ${this.version} and serves only a CLI of the same version.`,
        daemon: this.version,
        ...(clientVersion === null ? {} : { client: clientVersion }),
      });
    }
    try {
      return await this.route(request);
    } catch (error) {
      return this.refuse(error);
    }
  }

  private route(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const route = this.routes.find(
      (candidate) => candidate.method === request.method && candidate.path.test(pathname),
    );
    if (route === undefined) {
      return Promise.resolve(
        errorResponse(404, {
          code: 'route_unknown',
          message: `The Ripple daemon has no route ${request.method} ${pathname}.`,
        }),
      );
    }
    const segments = (route.path.exec(pathname) ?? []).slice(1).map(decodeSegment);
    return route.answer(request, segments);
  }

  private async registerAgent(request: Request): Promise<Response> {
    const { name } = await this.readJsonObject(request);
    if (typeof name !== 'string') {
      throw DomainError.createValidation('invalid_argument', 'name must be a string.', {
        argument: 'name',
      });
    }
    const token = await this.useCases.addAgent.execute(name);
    return Response.json({ name, token }, { status: 201 });
  }

  private async listAgents(): Promise<Response> {
    const { agents } = await this.useCases.listAgents.execute();
    return Response.json({ agents });
  }

  private async rotateAgentToken(name: string): Promise<Response> {
    const token = await this.useCases.rotateAgentToken.execute(name);
    return Response.json({ name, token });
  }

  private async listInbox(request: Request, agent: string): Promise<Response> {
    const cursor = new URL(request.url).searchParams.get('cursor');
    const inbox =
      cursor === null
        ? await this.useCases.listInbox.execute(agent)
        : await this.useCases.listInbox.execute(agent, cursor);
    return Response.json({ agent, ...inbox });
  }

  private async readJsonObject(request: Request): Promise<Record<string, unknown>> {
    const body: unknown = await request.json().catch(() => undefined);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw DomainError.createValidation(
        'invalid_argument',
        'The request body must be a JSON object.',
        {
          argument: 'body',
        },
      );
    }
    return Object.fromEntries(Object.entries(body));
  }

  private refuse(error: unknown): Response {
    const statusOfRefusal: Record<RefusalCode, number> = {
      invalid_argument: 400,
      body_too_long: 400,
      address_unsupported: 400,
      recipient_self: 400,
      not_a_question: 400,
      token_invalid: 401,
      agent_unknown: 404,
      recipient_unknown: 404,
      message_unknown: 404,
      agent_name_taken: 409,
      agent_removed: 409,
      recipient_removed: 409,
      idempotency_key_conflict: 409,
      not_recipient: 409,
      question_answered: 409,
      question_abandoned: 409,
      not_sender: 409,
    };
    if (error instanceof DomainError) {
      return errorResponse(statusOfRefusal[error.code], {
        code: error.code,
        message: error.message,
        ...error.details,
      });
    }
    console.error('ripple: an operator request failed:', error);
    return errorResponse(500, {
      code: 'internal_error',
      message: 'The Ripple daemon failed. Its log on stderr has the details.',
    });
  }
}
