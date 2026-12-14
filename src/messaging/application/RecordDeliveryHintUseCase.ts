import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';

// A delivery hint an agent's request reports (ADR 0009), recorded only while the request's token
// is still the agent's: the check and the record run in one transaction, with no await between
// them. A rotation or a removal then commits before it, and the token is refused with nothing
// recorded, or after it, and the forget that follows its commit drops the hint (ADR 0044). The
// hint is adapter data (headers, a tool call's `_meta`) the application must not type, so it comes
// as a closure, as the Transaction port takes its work.
export class RecordDeliveryHintUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly transaction: Transaction,
  ) {}

  async execute(agent: string, token: string, record: () => void): Promise<void> {
    const name = AgentName.create(agent);
    const tokenHash = await AgentToken.create(token).hash();
    await this.transaction.run(async () => {
      await this.agentLookup.checkCaller(name, tokenHash);
      record();
    });
  }
}
