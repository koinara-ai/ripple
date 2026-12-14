import {
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { Maybe } from '@/shared/domain/Maybe';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';

// ADR 0015: the daemon trusts only its OS user. A non-loopback Host is a DNS-rebinding page,
// and any Origin, `null` included, comes from a browser: Ripple serves no page and no CORS.

export type CredentialRefusal = 'token_missing' | 'token_invalid';

const agentRefusalMessages: Record<CredentialRefusal, string> = {
  token_missing: "Ripple needs this agent's token in the header Authorization: Bearer <token>.",
  token_invalid:
    'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
};

const operatorRefusalMessages: Record<CredentialRefusal, string> = {
  token_missing: 'Ripple needs the operator token in the header Authorization: Bearer <token>.',
  token_invalid: 'Ripple refused this operator token.',
};

export const refuseUntrustedCaller = (request: Request): Maybe<Response> =>
  Maybe.fromNullable(
    hostHeaderValidationResponse(request, localhostAllowedHostnames()) ??
      originValidationResponse(request, []),
  );

export const readBearerToken = (request: Request): Maybe<string> => {
  const match = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '');
  return Maybe.fromNullable(match?.[1]);
};

export const refuseAgentCredential = (refusal: CredentialRefusal): Response => {
  const message = agentRefusalMessages[refusal];
  const challenge =
    refusal === 'token_missing'
      ? 'Bearer realm="ripple"'
      : `Bearer realm="ripple", error="invalid_token", error_description="${message}"`;
  return Response.json(
    { jsonrpc: '2.0', id: null, error: { code: -32001, message, data: { code: refusal } } },
    { status: 401, headers: { 'www-authenticate': challenge } },
  );
};

export const refuseOperatorCredential = (refusal: CredentialRefusal): Response => {
  const challenge =
    refusal === 'token_missing'
      ? 'Bearer realm="ripple-operator"'
      : 'Bearer realm="ripple-operator", error="invalid_token"';
  return Response.json(
    { error: { code: refusal, message: operatorRefusalMessages[refusal] } },
    { status: 401, headers: { 'www-authenticate': challenge } },
  );
};

// ADR 0015: each refusal is logged with its status, path and code, never a token, hash or body.
export const logRefusal = (pathname: string, response: Response, code: string): Response => {
  logLine(`ripple: refused ${response.status} ${pathname} ${code}`);
  return response;
};

// A failure that is not a refusal: logged in full on stderr, answered without any detail.
export const answerInternalError = (error: unknown): Response => {
  logLine('ripple: a request failed:', error);
  return Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32603,
        message: 'Ripple failed on its side.',
        data: { code: 'internal_error' },
      },
    },
    { status: 500 },
  );
};
