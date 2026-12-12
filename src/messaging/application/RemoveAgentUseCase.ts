import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { AgentRemovalDto } from './AgentRemovalDto';
import type { CommittedChanges, NewsService } from './NewsService';

type Removal = { result: AgentRemovalDto; changes: CommittedChanges };

// Removing revokes the token and keeps the agent, so its name is never reissued (ADR 0001) and its
// messages stay. In the same transaction it abandons every pending question the agent asked or
// was asked (ADR 0006). Removing a removed agent succeeds and changes nothing.
// Once committed, the other agent of each abandoned question learns of it, and the removed agent's
// live waits check its token again, which ends them (ADR 0008).
export class RemoveAgentUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly news: NewsService,
  ) {}

  async execute(name: string): Promise<AgentRemovalDto> {
    const removal = await this.remove(name);
    this.news.afterCommit(removal.changes);
    return removal.result;
  }

  private remove(name: string): Promise<Removal> {
    return this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      if (!agent.isActive()) {
        return { result: { name, abandoned: 0, already_removed: true }, changes: {} };
      }
      const pending = await this.messageRepository.findPendingQuestions(agent.name);
      agent.remove();
      for (const question of pending) {
        question.abandonOnRemovalOf(agent.name);
      }
      await this.agentRepository.save(agent);
      for (const question of pending) {
        await this.messageRepository.save(question);
      }
      return {
        result: { name, abandoned: pending.length, already_removed: false },
        changes: { abandoned: pending, revoked: [agent.name] },
      };
    });
  }
}
