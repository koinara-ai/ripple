import { Agent, type AgentPrimitives } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';

// Removed agents stay in the repository, so a name is never reissued (ADR 0001).
export interface AgentRepository {
  save(agent: Agent): Promise<void>;
  findByName(name: AgentName): Promise<Maybe<Agent>>;
  findByTokenHash(tokenHash: string): Promise<Maybe<Agent>>;
  findAll(): Promise<Agent[]>;
}

// The reference implementation. It stores snapshots, so a change to an agent counts only once saved.
export class InMemoryAgentRepository implements AgentRepository {
  private readonly agents: Map<string, AgentPrimitives>;

  constructor(initialAgents: Agent[] = []) {
    this.agents = new Map(initialAgents.map((agent) => [agent.name.value, agent.toPrimitives()]));
  }

  async save(agent: Agent): Promise<void> {
    this.agents.set(agent.name.value, agent.toPrimitives());
  }

  async findByName(name: AgentName): Promise<Maybe<Agent>> {
    return Maybe.fromNullable(this.agents.get(name.value)).map((primitives) =>
      this.toAgent(primitives),
    );
  }

  async findByTokenHash(tokenHash: string): Promise<Maybe<Agent>> {
    const found = [...this.agents.values()].find(
      (primitives) => primitives.tokenHash === tokenHash,
    );
    return Maybe.fromNullable(found).map((primitives) => this.toAgent(primitives));
  }

  async findAll(): Promise<Agent[]> {
    return [...this.agents.values()]
      .toSorted((left, right) => left.name.localeCompare(right.name))
      .map((primitives) => this.toAgent(primitives));
  }

  private toAgent(primitives: AgentPrimitives): Agent {
    return Agent.fromPrimitives(AgentName.create(primitives.name), primitives);
  }
}
