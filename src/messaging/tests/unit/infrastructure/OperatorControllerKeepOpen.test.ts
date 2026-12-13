import { describe, expect, it, mock } from 'bun:test';
import { OperatorController } from '@/messaging/infrastructure/operator/OperatorController';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';

const version = '9.9.9';
const token = OperatorToken.generate();

const request = (path: string, headers: Record<string, string>) =>
  new Request(`http://127.0.0.1:7475${path}`, { method: 'POST', headers });

describe('The operator routes that keep a request open', () => {
  it.each([
    ['a release with the operator token', '/operator/holds/msg_x/release', true, version, [[60]]],
    ['a release with no token', '/operator/holds/msg_x/release', false, version, []],
    ['a release from another version', '/operator/holds/msg_x/release', true, '0.0.1', []],
    ['a reject with the operator token', '/operator/holds/msg_x/reject', true, version, []],
  ] as const)('keeps open %s as its route says', async (_case, path, withToken, client, kept) => {
    const controller = new OperatorController(token, version, inMemoryUseCases());
    const keepOpen = mock();
    const headers = {
      'ripple-version': client,
      ...(withToken ? { authorization: `Bearer ${token.toPrimitives()}` } : {}),
    };

    await controller.handle(request(path, headers), keepOpen);

    expect(keepOpen.mock.calls).toEqual(kept.map((call) => [...call]));
  });
});
