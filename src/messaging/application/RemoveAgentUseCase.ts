import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { AgentRemovalDto } from './AgentRemovalDto';
import type { AuditService } from './AuditService';
import type { CommittedChanges } from './CommittedChanges';
import type { NewsService } from './NewsService';

type Removal = { result: AgentRemovalDto; changes: CommittedChanges };

// Removing revokes the token and keeps the agent, so its name is never reissued (ADR 0001) and its
// messages stay. In the same transaction it abandons every pending question the agent asked or
// was asked (ADR 0006), and rejects every message held for it, as the operator's decision; one
// held from it stays held (ADR 0025). Removing a removed agent succeeds and changes nothing.
// Once committed, the other agent of each abandoned question learns of it, and the removed agent's
// live waits check its token again, which ends them (ADR 0008).
export class RemoveAgentUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly news: NewsService,
    private readonly audit: AuditService,
  ) {}

  async execute(name: string): Promise<AgentRemovalDto> {
    const removal = await this.remove(name);
    this.news.afterCommit(removal.changes);
    this.audit.afterCommit(removal.changes);
    return removal.result;
  }

  private remove(name: string): Promise<Removal> {
    return this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      if (!agent.isActive()) {
        return {
          result: { name, abandoned: 0, rejected: 0, already_removed: true },
          changes: {},
        };
      }
      const pending = await this.messageRepository.findPendingQuestions(agent.name);
      const held = await this.messageRepository.findHeldFor(agent.name);
      agent.remove();
      for (const question of pending) {
        question.abandonOnRemovalOf(agent.name);
      }
      // A held question is abandoned as removed first, and its rejection keeps that cause.
      const rejected = held.map(
        (message) => pending.find((question) => question.id.equals(message.id)) ?? message,
      );
      for (const message of rejected) {
        message.reject([]);
      }
      await this.agentRepository.save(agent);
      for (const message of [...pending, ...rejected]) {
        await this.messageRepository.save(message);
      }
      return {
        result: {
          name,
          abandoned: pending.length,
          rejected: rejected.length,
          already_removed: false,
        },
        changes: { abandoned: pending, heldOrRejected: rejected, revoked: [agent.name] },
      };
    });
  }
}
