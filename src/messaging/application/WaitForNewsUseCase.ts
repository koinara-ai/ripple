import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { WaitTimeout } from '@/messaging/domain/value-objects/WaitTimeout';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
import type { AuditService } from './AuditService';
import type { NewsDto } from './NewsDto';
import type { NewsService, Taken } from './NewsService';
import type { WaitForNewsRequest } from './WaitForNewsRequest';

const noNews = (): NewsDto => ({ messages: [], abandoned: [], held: [], unread_left: 0 });

type Watch = {
  waiter: AgentName;
  tokenHash: string;
  deadline: Date;
  abort: AbortSignal;
  take: () => Promise<Maybe<Taken>>;
};

// A wait reads the store, never an event queue: each raise of its signal sends it back to read,
// and the first wait to commit takes the batch (ADR 0008).
export class WaitForNewsUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly news: NewsService,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  async execute(request: WaitForNewsRequest, abort: AbortSignal): Promise<NewsDto> {
    const timeout = Maybe.fromNullable(request.timeoutSeconds).fold(
      WaitTimeout.byDefault,
      WaitTimeout.create,
    );
    // Once the wait returns, its last subscription ends too, so the agent no longer counts as
    // waiting and a later notification can reach it (ADR 0009).
    const done = new AbortController();
    const waiter = AgentName.create(request.waiter);
    try {
      return await this.waitForNews({
        waiter,
        tokenHash: await AgentToken.create(request.token).hash(),
        deadline: timeout.deadlineFrom(this.clock.now()),
        abort: AbortSignal.any([abort, done.signal]),
        take: () =>
          request.acknowledge === true
            ? this.news.takeAcknowledging(waiter)
            : this.news.take(waiter),
      });
    } finally {
      done.abort();
    }
  }

  // It subscribes before it reads, so a raise between the two is not lost.
  private async waitForNews(watch: Watch): Promise<NewsDto> {
    const signalled = this.news.next(watch.waiter, watch.deadline, watch.abort);
    const taken = await this.transaction.run(() => this.takeNews(watch));
    if (taken.isSome()) {
      const { news, changes } = taken.getOrThrow();
      this.audit.afterCommit(changes);
      return news;
    }
    return (await signalled) === 'raised' ? this.waitForNews(watch) : noNews();
  }

  // Messages are marked read only in the transaction that builds a result for a client still
  // there, so a client that cancelled or disconnected changes nothing (ADR 0008).
  private async takeNews(watch: Watch): Promise<Maybe<Taken>> {
    if (watch.abort.aborted) {
      return Maybe.none();
    }
    await this.agentLookup.checkCaller(watch.waiter, watch.tokenHash);
    return watch.take();
  }
}
