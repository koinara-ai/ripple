import { DomainError } from '../../../shared/domain/DomainError';
import { Maybe } from '../../../shared/domain/Maybe';
import type { AgentName } from '../value-objects/AgentName';

export type AgentStatus = 'active' | 'removed';

export type AgentPrimitives = {
  name: string;
  tokenHash?: string;
  status: AgentStatus;
};

// An agent's identity is its name, never reissued (ADR 0001). Ripple keeps only its token's hash
// (ADR 0002), and a removed agent keeps none.
export class Agent {
  private constructor(
    readonly name: AgentName,
    private tokenHash: Maybe<string>,
    private status: AgentStatus,
  ) {}

  static register(name: AgentName, tokenHash: string): Agent {
    return new Agent(name, Maybe.some(tokenHash), 'active');
  }

  static fromPrimitives(name: AgentName, primitives: Omit<AgentPrimitives, 'name'>): Agent {
    return new Agent(name, Maybe.fromNullable(primitives.tokenHash), primitives.status);
  }

  rotateToken(tokenHash: string): void {
    if (!this.isActive()) {
      throw DomainError.createConflict(
        'agent_removed',
        `${this.name.value} was removed, so it cannot get a new token. Register a new name with ripple agent add.`,
      );
    }
    this.tokenHash = Maybe.some(tokenHash);
  }

  remove(): void {
    this.status = 'removed';
    this.tokenHash = Maybe.none();
  }

  // A removed agent will never read a message, so nothing is sent to it (ADR 0001).
  checkReceivesMessages(): void {
    if (!this.isActive()) {
      throw DomainError.createConflict(
        'recipient_removed',
        `${this.name.value} was removed and will never read a message.`,
      );
    }
  }

  // A wait holds its call longer than any other, so it checks again that the token it came with
  // is still current: a rotation or a removal ends it (ADR 0008).
  checkToken(tokenHash: string): void {
    const isCurrent = this.tokenHash.fold(
      () => false,
      (current) => current === tokenHash,
    );
    if (!isCurrent) {
      throw DomainError.createNotFound(
        'token_invalid',
        'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
      );
    }
  }

  isActive(): boolean {
    return this.status === 'active';
  }

  toPrimitives(): AgentPrimitives {
    return this.tokenHash.fold(
      () => ({ name: this.name.toPrimitives(), status: this.status }),
      (tokenHash) => ({ name: this.name.toPrimitives(), tokenHash, status: this.status }),
    );
  }
}
