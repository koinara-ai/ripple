import { describe, expect, it, spyOn } from 'bun:test';
import {
  answerInternalError,
  logRefusal,
  readBearerToken,
  refuseAgentCredential,
  refuseOperatorCredential,
  refuseUntrustedCaller,
} from '@/shared/infrastructure/daemon/requestRefusals';

const requestTo = (headers: Record<string, string>) =>
  new Request('http://127.0.0.1:7475/mcp', { method: 'POST', headers });

describe('Refusing untrusted callers', () => {
  it('lets a request through when its host is a loopback name and it carries no origin', () => {
    const hosts = ['127.0.0.1:7475', 'localhost:7475', '[::1]:7475', '127.0.0.1'];

    const refusals = hosts.map((host) => refuseUntrustedCaller(requestTo({ host })));

    expect(refusals.every((refusal) => refusal.isNone())).toBe(true);
  });

  it('refuses with 403 a host that is not loopback, as a rebinding page would send', async () => {
    const request = requestTo({ host: 'evil.example.com:7475' });

    const refusal = refuseUntrustedCaller(request).getOrThrow();

    expect(refusal.status).toBe(403);
    expect(await refusal.text()).toContain('Invalid Host');
  });

  it('refuses with 403 any request that carries an origin, null included', () => {
    const origins = ['http://127.0.0.1:3000', 'null'];

    const statuses = origins.map(
      (origin) =>
        refuseUntrustedCaller(requestTo({ host: '127.0.0.1:7475', origin })).getOrThrow().status,
    );

    expect(statuses).toEqual([403, 403]);
  });
});

describe('Reading a bearer token', () => {
  it('reads the token of a Bearer authorization header', () => {
    const request = requestTo({ authorization: 'Bearer rpl_abc' });

    const token = readBearerToken(request);

    expect(token.getOrThrow()).toBe('rpl_abc');
  });

  it('finds no token without an authorization header or with another scheme', () => {
    const requests = [
      requestTo({}),
      requestTo({ authorization: 'Basic dXNlcjpwYXNz' }),
      requestTo({ authorization: 'Bearer ' }),
    ];

    const tokens = requests.map(readBearerToken);

    expect(tokens.every((token) => token.isNone())).toBe(true);
  });
});

describe('Refusing an agent credential on /mcp', () => {
  it('answers a missing token with 401, the ripple realm and the token_missing code', async () => {
    const refusal = refuseAgentCredential('token_missing');

    const body = await refusal.json();

    expect(refusal.status).toBe(401);
    expect(refusal.headers.get('www-authenticate')).toBe('Bearer realm="ripple"');
    expect(body).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32001,
        message: "Ripple needs this agent's token in the header Authorization: Bearer <token>.",
        data: { code: 'token_missing' },
      },
    });
  });

  it('answers any other token with 401, invalid_token and the token_invalid code', async () => {
    const refusal = refuseAgentCredential('token_invalid');

    const body = await refusal.json();

    expect(refusal.status).toBe(401);
    expect(refusal.headers.get('www-authenticate')).toBe(
      'Bearer realm="ripple", error="invalid_token", error_description="Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon."',
    );
    expect(body).toMatchObject({ error: { data: { code: 'token_invalid' } } });
  });
});

describe('Refusing an operator credential on /operator/', () => {
  it('answers a missing token with 401, the operator realm and a plain JSON error', async () => {
    const refusal = refuseOperatorCredential('token_missing');

    const body = await refusal.json();

    expect(refusal.status).toBe(401);
    expect(refusal.headers.get('www-authenticate')).toBe('Bearer realm="ripple-operator"');
    expect(body).toEqual({
      error: {
        code: 'token_missing',
        message: 'Ripple needs the operator token in the header Authorization: Bearer <token>.',
      },
    });
  });

  it('answers any other token, an agent token included, with token_invalid', async () => {
    const refusal = refuseOperatorCredential('token_invalid');

    const body = await refusal.json();

    expect(refusal.headers.get('www-authenticate')).toBe(
      'Bearer realm="ripple-operator", error="invalid_token"',
    );
    expect(body).toEqual({
      error: { code: 'token_invalid', message: 'Ripple refused this operator token.' },
    });
  });
});

describe('Logging a refusal or a failure', () => {
  it('logs a refusal with its status, path and code, and a failure with its error', () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);

    logRefusal('/mcp', new Response(null, { status: 401 }), 'token_invalid');
    answerInternalError(new Error('broken'));
    const lines = log.mock.calls.map((call) => String(call[0]));
    log.mockRestore();

    expect(lines).toEqual([
      'ripple: refused 401 /mcp token_invalid',
      expect.stringMatching(/^ripple: a request failed: Error: broken/),
    ]);
  });
});
