import type { AgentName } from '../value-objects/AgentName';

export type AgentStatus = 'active' | 'removed';

export type AgentPrimitives = {
  name: string;
  tokenHash: string;
  status: AgentStatus;
};

// An agent's identity is its name, never reissued (ADR 0001). Ripple keeps only its token's hash (ADR 0002).
export class Agent {
  private constructor(
    readonly name: AgentName,
    private tokenHash: string,
    private status: AgentStatus,
  ) {}

  static register(name: AgentName, tokenHash: string): Agent {
    return new Agent(name, tokenHash, 'active');
  }

  static fromPrimitives(name: AgentName, primitives: Omit<AgentPrimitives, 'name'>): Agent {
    return new Agent(name, primitives.tokenHash, primitives.status);
  }

  rotateToken(tokenHash: string): void {
    this.tokenHash = tokenHash;
  }

  isActive(): boolean {
    return this.status === 'active';
  }

  toPrimitives(): AgentPrimitives {
    return { name: this.name.toPrimitives(), tokenHash: this.tokenHash, status: this.status };
  }
}
