import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { NewsCountDto } from './NewsCountDto';
import type { NewsService } from './NewsService';

// Counts the news a notifier's pointer announces, changing nothing (ADR 0009): the count is read
// when the pointer goes out, in a transaction of its own (ADR 0012).
export class CountNewsUseCase {
  constructor(
    private readonly news: NewsService,
    private readonly transaction: Transaction,
  ) {}

  execute(agent: string): Promise<NewsCountDto> {
    return this.transaction.run(() => this.news.count(AgentName.create(agent)));
  }
}
