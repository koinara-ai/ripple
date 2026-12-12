// A test agent's token is made from its name, so a request names its token as it names its agent.
// The agent is registered with that token's SHA-256 hash, as AddAgentUseCase stores it (ADR 0002).
export const tokenOf = (name: string): string => `rpl_${name.padEnd(43, '_')}`;

export const tokenHashOf = (name: string): string =>
  new Bun.CryptoHasher('sha256').update(tokenOf(name)).digest('hex');

// ADR 0015: every refusal of a token reads the same.
export const tokenRefusal = {
  code: 'token_invalid',
  message:
    'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
};
