import type { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import type { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import type { ListHeldMessagesUseCase } from '@/messaging/application/ListHeldMessagesUseCase';
import type { ListHooksUseCase } from '@/messaging/application/ListHooksUseCase';
import type { ListInboxUseCase } from '@/messaging/application/ListInboxUseCase';
import type { ListMessagesUseCase } from '@/messaging/application/ListMessagesUseCase';
import type { ListWaitingUseCase } from '@/messaging/application/ListWaitingUseCase';
import type { RejectHeldMessageUseCase } from '@/messaging/application/RejectHeldMessageUseCase';
import type { ReleaseHeldMessageUseCase } from '@/messaging/application/ReleaseHeldMessageUseCase';
import type { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import type { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import type { SearchMessagesUseCase } from '@/messaging/application/SearchMessagesUseCase';
import type { SetContactsUseCase } from '@/messaging/application/SetContactsUseCase';
import type { ShowContactsUseCase } from '@/messaging/application/ShowContactsUseCase';
import type { ShowConversationUseCase } from '@/messaging/application/ShowConversationUseCase';
import type { ShowMessageUseCase } from '@/messaging/application/ShowMessageUseCase';
import { DomainError, type RefusalCode } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';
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
  setContacts: SetContactsUseCase;
  showContacts: ShowContactsUseCase;
  listInbox: ListInboxUseCase;
  showMessage: ShowMessageUseCase;
  searchMessages: SearchMessagesUseCase;
  listMessages: ListMessagesUseCase;
  showConversation: ShowConversationUseCase;
  listHeldMessages: ListHeldMessagesUseCase;
  releaseHeldMessage: ReleaseHeldMessageUseCase;
  rejectHeldMessage: RejectHeldMessageUseCase;
  listHooks: ListHooksUseCase;
  listWaiting: ListWaitingUseCase;
};

type Route = {
  method: 'GET' | 'POST' | 'PUT';
  path: RegExp;
  answer: (request: Request, segments: string[]) => Promise<Response>;
  // Past the server's idle timeout, for a route whose work may take longer.
  keepOpenSeconds?: number;
};

// What lets a route keep its request open past the server's idle timeout.
export type KeepOpen = (seconds: number) => void;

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
      path: /^\/operator\/agents\/([^/]+)\/contacts$/,
      answer: async (_request, [name = '']) =>
        Response.json(await this.useCases.showContacts.execute(name)),
    },
    {
      method: 'PUT',
      path: /^\/operator\/agents\/([^/]+)\/contacts$/,
      answer: (request, [name = '']) => this.setContacts(request, name),
    },
    {
      method: 'GET',
      path: /^\/operator\/agents\/([^/]+)\/inbox$/,
      answer: (request, [name = '']) => this.listInbox(request, name),
    },
    {
      method: 'GET',
      path: /^\/operator\/agents\/([^/]+)\/search$/,
      answer: (request, [name = '']) => this.searchMessages(request, name),
    },
    {
      method: 'GET',
      path: /^\/operator\/messages$/,
      answer: (request) => this.listMessages(request),
    },
    {
      method: 'GET',
      path: /^\/operator\/messages\/([^/]+)$/,
      answer: async (_request, [id = '']) =>
        Response.json(await this.useCases.showMessage.execute(id)),
    },
    {
      method: 'GET',
      path: /^\/operator\/conversations\/([^/]+)$/,
      answer: (request, [id = '']) => this.showConversation(request, id),
    },
    {
      method: 'GET',
      path: /^\/operator\/holds$/,
      answer: async (request) =>
        Response.json(
          await this.useCases.listHeldMessages.execute(
            new URL(request.url).searchParams.get('cursor') ?? undefined,
          ),
        ),
    },
    {
      method: 'POST',
      path: /^\/operator\/holds\/([^/]+)\/release$/,
      answer: async (_request, [id = '']) =>
        Response.json(await this.useCases.releaseHeldMessage.execute(id)),
      // A release runs the remaining deliver hooks, up to 45 s in all (ADR 0025): past the
      // server's 10 s idle timeout, which would cut it while the daemon still commits it.
      keepOpenSeconds: 60,
    },
    {
      method: 'POST',
      path: /^\/operator\/holds\/([^/]+)\/reject$/,
      answer: async (_request, [id = '']) =>
        Response.json(await this.useCases.rejectHeldMessage.execute(id)),
    },
    {
      method: 'GET',
      path: /^\/operator\/waiting$/,
      answer: async (request) =>
        Response.json(
          await this.useCases.listWaiting.execute(
            new URL(request.url).searchParams.get('cursor') ?? undefined,
          ),
        ),
    },
    {
      method: 'GET',
      path: /^\/operator\/hooks$/,
      answer: async () => Response.json(this.useCases.listHooks.execute()),
    },
  ];

  constructor(
    private readonly operatorToken: OperatorToken,
    private readonly version: string,
    private readonly useCases: OperatorUseCases,
  ) {}

  // A request keeps the server's idle timeout until its token, its version and its route are known.
  async handle(request: Request, keepOpen: KeepOpen = () => {}): Promise<Response> {
    const presented = readBearerToken(request);
    const { pathname } = new URL(request.url);
    if (presented.isNone()) {
      return logRefusal(pathname, refuseOperatorCredential('token_missing'), 'token_missing');
    }
    if (!this.operatorToken.matches(presented.getOrThrow())) {
      return logRefusal(pathname, refuseOperatorCredential('token_invalid'), 'token_invalid');
    }
    const response = await this.answer(request, keepOpen);
    response.headers.set('ripple-version', this.version);
    return response;
  }

  private async answer(request: Request, keepOpen: KeepOpen): Promise<Response> {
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
      return await this.route(request, keepOpen);
    } catch (error) {
      return this.refuse(error);
    }
  }

  private route(request: Request, keepOpen: KeepOpen): Promise<Response> {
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
    if (route.keepOpenSeconds !== undefined) {
      keepOpen(route.keepOpenSeconds);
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

  // The replace is a command; the answer is the query run after it, so the CLI prints what the
  // daemon holds with one request (ADR 0042).
  private async setContacts(request: Request, name: string): Promise<Response> {
    const { contacts } = await this.readJsonObject(request);
    if (!Array.isArray(contacts) || !contacts.every((contact) => typeof contact === 'string')) {
      throw DomainError.createValidation(
        'invalid_argument',
        'contacts must be a list of agent names.',
        { argument: 'contacts' },
      );
    }
    await this.useCases.setContacts.execute(name, contacts);
    return Response.json(await this.useCases.showContacts.execute(name));
  }

  private async listInbox(request: Request, agent: string): Promise<Response> {
    const cursor = new URL(request.url).searchParams.get('cursor');
    const inbox =
      cursor === null
        ? await this.useCases.listInbox.execute(agent)
        : await this.useCases.listInbox.execute(agent, cursor);
    return Response.json({ agent, ...inbox });
  }

  // Each criterion is a query parameter, the first one when repeated; an absent one is no criterion,
  // an empty one is passed on for the use case to refuse, and any other parameter is ignored, as the
  // inbox route ignores it.
  private async searchMessages(request: Request, agent: string): Promise<Response> {
    const parameters = new URL(request.url).searchParams;
    const read = (name: string) => Maybe.fromNullable(parameters.get(name));
    const absent = () => ({});
    const found = await this.useCases.searchMessages.execute({
      agent,
      ...read('text').fold(absent, (text) => ({ text })),
      ...read('from').fold(absent, (from) => ({ from })),
      ...read('kind').fold(absent, (kind) => ({ kind })),
      ...read('cursor').fold(absent, (cursor) => ({ cursor })),
    });
    return Response.json({ agent, ...found });
  }

  private async listMessages(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams;
    const cursor = query.get('cursor');
    const last = query.get('last');
    return Response.json(
      await this.useCases.listMessages.execute(
        cursor ?? undefined,
        last === null ? undefined : this.parseLast(last),
      ),
    );
  }

  // A last that is not written in decimal digits reaches the use case as no number, which it
  // refuses: Number alone would take 1e1, 0x0a and 1.0.
  private parseLast(text: string): number {
    return /^[0-9]+$/.test(text) ? Number(text) : Number.NaN;
  }

  private async showConversation(request: Request, id: string): Promise<Response> {
    const cursor = new URL(request.url).searchParams.get('cursor');
    return Response.json(
      cursor === null
        ? await this.useCases.showConversation.execute(id)
        : await this.useCases.showConversation.execute(id, cursor),
    );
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
      recipient_not_contact: 409,
      idempotency_key_conflict: 409,
      not_recipient: 409,
      question_answered: 409,
      question_abandoned: 409,
      not_sender: 409,
      // No operator route refuses it: only the news tool does.
      wake_not_bound: 409,
      message_refused: 409,
      // No operator route refuses it: only send and reply do.
      hook_failed: 409,
      answer_held: 409,
      message_not_held: 409,
      message_withheld: 409,
    };
    if (error instanceof DomainError) {
      return errorResponse(statusOfRefusal[error.code], {
        code: error.code,
        message: error.message,
        ...error.details,
      });
    }
    logLine('ripple: an operator request failed:', error);
    return errorResponse(500, {
      code: 'internal_error',
      message: 'The Ripple daemon failed. Its log on stderr has the details.',
    });
  }
}
