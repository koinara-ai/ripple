import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import type { AgentLookupService } from './AgentLookupService';
import type { NewsRequestEnd, NewsRequests } from './ports/NewsRequests';

// A news request as the MCP endpoint passes it: the authenticated agent and the token its call came
// with. The client's abort travels beside it, as it is no value.
export type AwaitNewsRequest = { agent: string; token: string };

// Holds a wake path's request until its agent has news, and answers with the counts, marking
// nothing (ADR 0044). Only a bound wake path serves it. The token is checked when the request opens
// and again when it ends.
export class AwaitNewsUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly requests: NewsRequests,
    private readonly transaction: Transaction,
  ) {}

  async execute(request: AwaitNewsRequest, abort: AbortSignal): Promise<NewsRequestEnd> {
    const agent = AgentName.create(request.agent);
    const tokenHash = await AgentToken.create(request.token).hash();
    await this.transaction.run(() => this.agentLookup.checkCaller(agent, tokenHash));
    if (!this.requests.serves()) {
      throw DomainError.createConflict(
        'wake_not_bound',
        'No wake path of this daemon serves news requests. Its operator adds "in-session" to the wake list.',
      );
    }
    const end = await this.requests.open(agent, abort);
    // A rotation or a removal while it was held: the caller learns its token stopped, as a wait
    // does, and no count goes to it (ADR 0008).
    await this.transaction.run(() => this.agentLookup.checkCaller(agent, tokenHash));
    return end;
  }
}
