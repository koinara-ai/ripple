import { AgentName } from '@/messaging/domain/value-objects/AgentName';

// Contacts are mutual and set only by the operator (ADR 0042): replacing an agent's contacts drops
// every pair it was in, on either side, and makes each new contact's pair with it. Whether an agent
// is scoped is kept apart from its pairs, so it stays scoped when its last pair is dropped. A
// removed agent's pairs and scoped state stay. Every list is in name order.
export interface ContactRepository {
  replace(agent: AgentName, contacts: AgentName[]): Promise<void>;
  scope(agents: AgentName[]): Promise<void>;
  unscope(agent: AgentName): Promise<void>;
  findContacts(agent: AgentName): Promise<AgentName[]>;
  isScoped(agent: AgentName): Promise<boolean>;
  findScoped(): Promise<AgentName[]>;
}

// The reference implementation: each agent's contacts by name, both sides of every pair.
export class InMemoryContactRepository implements ContactRepository {
  private readonly contacts = new Map<string, Set<string>>();
  private readonly scoped = new Set<string>();

  async replace(agent: AgentName, contacts: AgentName[]): Promise<void> {
    for (const others of this.contacts.values()) {
      others.delete(agent.value);
    }
    this.contacts.set(agent.value, new Set(contacts.map((contact) => contact.value)));
    for (const contact of contacts) {
      this.contacts.set(
        contact.value,
        (this.contacts.get(contact.value) ?? new Set()).add(agent.value),
      );
    }
  }

  async scope(agents: AgentName[]): Promise<void> {
    for (const agent of agents) {
      this.scoped.add(agent.value);
    }
  }

  async unscope(agent: AgentName): Promise<void> {
    this.scoped.delete(agent.value);
  }

  async findContacts(agent: AgentName): Promise<AgentName[]> {
    return this.namesOf([...(this.contacts.get(agent.value) ?? [])]);
  }

  async isScoped(agent: AgentName): Promise<boolean> {
    return this.scoped.has(agent.value);
  }

  async findScoped(): Promise<AgentName[]> {
    return this.namesOf([...this.scoped]);
  }

  private namesOf(texts: string[]): AgentName[] {
    return texts.toSorted().map((text) => AgentName.fromPrimitives(text));
  }
}
