import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

export type AgentStatus = 'active' | 'removed';

export type AgentPrimitives = {
  name: string;
  tokenHash?: string;
  status: AgentStatus;
  lastSeenAt?: string;
};

// An agent's identity is its name, never reissued (ADR 0001). Ripple keeps only its token's hash
// (ADR 0002), and a removed agent keeps none.
export class Agent {
  private constructor(
    readonly name: AgentName,
    private tokenHash: Maybe<string>,
    private status: AgentStatus,
    private lastSeenAt: Maybe<Date>,
  ) {}

  static register(name: AgentName, tokenHash: string): Agent {
    return new Agent(name, Maybe.some(tokenHash), 'active', Maybe.none());
  }

  static fromPrimitives(name: AgentName, primitives: Omit<AgentPrimitives, 'name'>): Agent {
    return new Agent(
      name,
      Maybe.fromNullable(primitives.tokenHash),
      primitives.status,
      Maybe.fromNullable(primitives.lastSeenAt).map((lastSeenAt) => new Date(lastSeenAt)),
    );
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

  // When an agent was last seen is kept to within a minute, so an agent that calls often costs the
  // store one write a minute, not one per request (ADR 0023). A time ahead of the clock, after the
  // clock was set back, is outdated too, or it would stay frozen until the clock caught up.
  isLastSeenOutdatedAt(at: Date): boolean {
    const aMinute = 60_000;
    return this.lastSeenAt.fold(
      () => true,
      (lastSeenAt) => {
        const elapsed = at.getTime() - lastSeenAt.getTime();
        return elapsed < 0 || elapsed >= aMinute;
      },
    );
  }

  markSeenAt(at: Date): void {
    this.lastSeenAt = Maybe.some(at);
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
      // Stryker disable next-line ArrowFunction: undefined is as false, and only !isCurrent reads it
      () => false,
      (current) => current === tokenHash,
    );
    if (!isCurrent) {
      throw AgentToken.refusal();
    }
  }

  isActive(): boolean {
    return this.status === 'active';
  }

  toPrimitives(): AgentPrimitives {
    // Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
    const absent = () => ({});
    return {
      name: this.name.toPrimitives(),
      ...this.tokenHash.fold(absent, (tokenHash) => ({ tokenHash })),
      status: this.status,
      ...this.lastSeenAt.fold(absent, (lastSeenAt) => ({ lastSeenAt: lastSeenAt.toISOString() })),
    };
  }
}
