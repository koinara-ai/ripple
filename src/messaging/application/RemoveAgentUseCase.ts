import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { AgentRemovalDto } from './AgentRemovalDto';
import type { NewsAnnouncementService } from './NewsAnnouncementService';
import type { NewsSignal } from './ports/NewsSignal';

type Removal = { result: AgentRemovalDto; removed: AgentName[]; toldOf: AgentName[] };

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
    private readonly newsSignal: NewsSignal,
    private readonly newsAnnouncement: NewsAnnouncementService,
  ) {}

  async execute(name: string): Promise<AgentRemovalDto> {
    const removal = await this.remove(name);
    this.newsAnnouncement.announce(removal.toldOf);
    this.newsSignal.raise(removal.removed);
    return removal.result;
  }

  private remove(name: string): Promise<Removal> {
    return this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      if (!agent.isActive()) {
        return { result: { name, abandoned: 0, already_removed: true }, removed: [], toldOf: [] };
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
        removed: [agent.name],
        toldOf: pending.map((question) => question.otherAgentThan(agent.name)),
      };
    });
  }
}
