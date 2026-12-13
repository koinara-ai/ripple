import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { Contacts } from '@/messaging/domain/value-objects/Contacts';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';

// Replaces an agent's contacts, mutually, all or nothing (ADR 0042). Contacts scope the agent and
// each of them, and a former contact stays scoped; clearing them, with none, makes the agent
// alone no longer scoped. Every name
// is looked up before the first write, in the same transaction. A removed agent may be named:
// names are never reissued.
export class SetContactsUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly contactRepository: ContactRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(name: string, contacts: string[]): Promise<void> {
    const requested = Contacts.create(name, contacts).toPrimitives();
    await this.transaction.run(async () => {
      const agent = (await this.agentLookup.findNamed(name)).name;
      const found = await Promise.all(
        requested.map(async (contact) => (await this.agentLookup.findNamed(contact)).name),
      );
      await this.contactRepository.replace(agent, found);
      if (found.length === 0) {
        await this.contactRepository.unscope(agent);
        return;
      }
      await this.contactRepository.scope([agent, ...found]);
    });
  }
}
