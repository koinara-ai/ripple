import type { Database } from 'bun:sqlite';
import type { Refusal } from '@/messaging/domain/entities/Refusal';
import type { RefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// One row per refusal record, in the table `refusals` (ADR 0025).
export class SqliteRefusalRepository implements RefusalRepository {
  constructor(private readonly database: Database) {}

  async save(refusal: Refusal): Promise<void> {
    const { id, sender, recipient, refusedAt, hook } = refusal.toPrimitives();
    this.database
      .query(
        `insert into refusals (id, sender, recipient, refused_at, hook)
         values ($id, $sender, $recipient, $refusedAt, $hook)`,
      )
      .run({ id, sender, recipient, refusedAt, hook });
  }

  // One range of the pair's index per direction, so the count never scans the table.
  async countBetween(one: AgentName, other: AgentName, since: Date): Promise<number> {
    const row = this.database
      .query<{ count: number }, { one: string; other: string; since: string }>(
        `select
           (select count(*) from refusals
             where sender = $one and recipient = $other and refused_at >= $since)
           + (select count(*) from refusals
             where sender = $other and recipient = $one and refused_at >= $since) as count`,
      )
      .get({ one: one.value, other: other.value, since: since.toISOString() });
    // Stryker disable next-line OptionalChaining: a count(*) query always gives one row
    return row?.count ?? 0;
  }
}
