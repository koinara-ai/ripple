import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0002: `rpl_` plus 43 base64url characters from 32 random bytes. Opaque: it holds no name.
// Ripple stores only its SHA-256 hash, so a lost token is replaced, never shown again.
const agentTokenFormat = /^rpl_[A-Za-z0-9_-]{43}$/;
const randomByteCount = 32;

const toHex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

export class AgentToken {
  private constructor(readonly value: string) {}

  static generate(): AgentToken {
    const bytes = crypto.getRandomValues(new Uint8Array(randomByteCount));
    return new AgentToken(`rpl_${bytes.toBase64({ alphabet: 'base64url', omitPadding: true })}`);
  }

  static isWellFormed(value: string): boolean {
    return agentTokenFormat.test(value);
  }

  static create(value: string): AgentToken {
    if (!AgentToken.isWellFormed(value)) {
      throw AgentToken.refusal();
    }
    return new AgentToken(value);
  }

  // ADR 0015: every refusal of a token reads the same, so a caller cannot tell an unknown token
  // from a rotated or revoked one.
  static refusal(): DomainError {
    return DomainError.createNotFound(
      'token_invalid',
      'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
    );
  }

  async hash(): Promise<string> {
    return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.value)));
  }

  toPrimitives(): string {
    return this.value;
  }
}
