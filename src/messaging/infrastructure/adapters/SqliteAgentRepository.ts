import type { Database } from 'bun:sqlite';
import { Agent, type AgentStatus } from '@/messaging/domain/entities/Agent';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';

type AgentRow = {
  name: string;
  token_hash: string | null;
  status: AgentStatus;
  last_seen_at: string | null;
};

const columns = 'name, token_hash, status, last_seen_at';

export class SqliteAgentRepository implements AgentRepository {
  constructor(private readonly database: Database) {}

  async save(agent: Agent): Promise<void> {
    const { name, tokenHash, status, lastSeenAt } = agent.toPrimitives();
    this.database
      .query(
        `insert into agents (${columns}) values ($name, $tokenHash, $status, $lastSeenAt)
         on conflict (name) do update set token_hash = excluded.token_hash,
           status = excluded.status, last_seen_at = excluded.last_seen_at`,
      )
      .run({ name, tokenHash: tokenHash ?? null, status, lastSeenAt: lastSeenAt ?? null });
  }

  async findByName(name: AgentName): Promise<Maybe<Agent>> {
    const row = this.database
      .query<AgentRow, { name: string }>(`select ${columns} from agents where name = $name`)
      .get({ name: name.value });
    return Maybe.fromNullable(row).map((found) => this.toAgent(found));
  }

  async findByTokenHash(tokenHash: string): Promise<Maybe<Agent>> {
    const row = this.database
      .query<AgentRow, { tokenHash: string }>(
        `select ${columns} from agents where token_hash = $tokenHash`,
      )
      .get({ tokenHash });
    return Maybe.fromNullable(row).map((found) => this.toAgent(found));
  }

  async findAll(): Promise<Agent[]> {
    return this.database
      .query<AgentRow, []>(`select ${columns} from agents order by name`)
      .all()
      .map((row) => this.toAgent(row));
  }

  private toAgent(row: AgentRow): Agent {
    return Agent.fromPrimitives(AgentName.create(row.name), {
      status: row.status,
      ...(row.token_hash === null ? {} : { tokenHash: row.token_hash }),
      ...(row.last_seen_at === null ? {} : { lastSeenAt: row.last_seen_at }),
    });
  }
}
