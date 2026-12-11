import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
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
  });

  it('hashes a known token to its known SHA-256 digest, so stored hashes survive upgrades', async () => {
    const token = AgentToken.create(`rpl_${'A'.repeat(43)}`);

    const hash = await token.hash();

    expect(hash).toBe('513880ac29d7fa9c44826186891adb82e0c241d7c2757b02caa4bace09e95ca6');
  });

  it('refuses a presented value that is not an agent token, as an invalid token', () => {
    const presented = [
      'not-a-token',
      `rpl_${'A'.repeat(42)}`,
      `rpl_${'A'.repeat(44)}`,
      `rpl_${'A'.repeat(42)}!`,
    ];

    const refusals = presented.map((value) => {
      try {
        AgentToken.create(value);
        return 'accepted';
      } catch (error) {
        return error instanceof DomainError ? error.code : 'unknown';
      }
    });

    expect(refusals).toEqual(['token_invalid', 'token_invalid', 'token_invalid', 'token_invalid']);
  });
});
