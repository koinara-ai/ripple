import { describe, expect, it } from 'bun:test';
import { AgentToken } from '../../../domain/value-objects/AgentToken';

describe('AgentToken', () => {
  it('is generated as rpl_ followed by 43 base64url characters', () => {
    const token = AgentToken.generate();

    const text = token.toPrimitives();

    expect(text).toMatch(/^rpl_[A-Za-z0-9_-]{43}$/);
  });

  it('is never generated twice', () => {
    const count = 100;

    const tokens = new Set(
      Array.from({ length: count }, () => AgentToken.generate().toPrimitives()),
    );

    expect(tokens.size).toBe(count);
  });

  it('hashes to the same SHA-256 hex digest every time, never to its own text', async () => {
    const token = AgentToken.generate();

    const [first, second] = await Promise.all([
      token.hash(),
      AgentToken.create(token.toPrimitives()).hash(),
    ]);

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);
    expect(first).not.toContain(token.toPrimitives());
  });

  it('refuses a presented value that is not an agent token', () => {
    const presented = 'not-a-token';

    const create = () => AgentToken.create(presented);

    expect(create).toThrow('not an agent token');
  });
});
