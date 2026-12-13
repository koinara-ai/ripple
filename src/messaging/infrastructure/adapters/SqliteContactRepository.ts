import type { Database } from 'bun:sqlite';
import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';

// Each pair is two rows, one from each side, and each scoped agent one row (ADR 0042).
export class SqliteContactRepository implements ContactRepository {
  constructor(private readonly database: Database) {}

  async replace(agent: AgentName, contacts: AgentName[]): Promise<void> {
    this.database
      .query('delete from contacts where agent = $agent or contact = $agent')
      .run({ agent: agent.value });
    const insert = this.database.query(
      'insert into contacts (agent, contact) values ($agent, $contact), ($contact, $agent)',
    );
    for (const contact of contacts) {
      insert.run({ agent: agent.value, contact: contact.value });
    }
  }

  async findContacts(agent: AgentName): Promise<AgentName[]> {
    return this.namesOf(
      this.database
        .query<{ name: string }, { agent: string }>(
          'select contact as name from contacts where agent = $agent order by contact',
        )
        .all({ agent: agent.value }),
    );
  }

  async scope(agents: AgentName[]): Promise<void> {
    const insert = this.database.query(
      'insert into scoped_agents (agent) values ($agent) on conflict do nothing',
    );
    for (const agent of agents) {
      insert.run({ agent: agent.value });
    }
  }

  async unscope(agent: AgentName): Promise<void> {
    this.database
      .query('delete from scoped_agents where agent = $agent')
      .run({ agent: agent.value });
  }

  async isScoped(agent: AgentName): Promise<boolean> {
    return (
      this.database
        .query<{ agent: string }, { agent: string }>(
          'select agent from scoped_agents where agent = $agent',
        )
        .get({ agent: agent.value }) !== null
    );
  }

  async findScoped(): Promise<AgentName[]> {
    return this.namesOf(
      this.database
        .query<{ name: string }, []>('select agent as name from scoped_agents order by agent')
        .all(),
    );
  }

  private namesOf(rows: { name: string }[]): AgentName[] {
    return rows.map((row) => AgentName.fromPrimitives(row.name));
  }
}
