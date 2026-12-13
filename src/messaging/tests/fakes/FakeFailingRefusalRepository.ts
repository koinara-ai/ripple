import type { Refusal } from '@/messaging/domain/entities/Refusal';
import type { RefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// A refusal store whose n-th save fails with a given error, so a test shows that the run which
// writes refusal records rolls back whole when one of them fails.
export class FakeFailingRefusalRepository implements RefusalRepository {
  private failing: { savesLeft: number; failure: Error } | undefined;

  constructor(private readonly store: RefusalRepository) {}

  failSave(nth: number, failure: Error): void {
    this.failing = { savesLeft: nth, failure };
  }

  async save(refusal: Refusal): Promise<void> {
    if (this.failing !== undefined) {
      this.failing.savesLeft -= 1;
      if (this.failing.savesLeft === 0) {
        const { failure } = this.failing;
        this.failing = undefined;
        throw failure;
      }
    }
    await this.store.save(refusal);
  }

  countBetween(one: AgentName, other: AgentName, since: Date): Promise<number> {
    return this.store.countBetween(one, other, since);
  }
}
