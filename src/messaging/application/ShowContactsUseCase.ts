import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { AgentLookupService } from './AgentLookupService';
import type { ContactsDto } from './ContactsDto';

// The contacts of an agent the operator names, removed agents included (ADR 0042).
export class ShowContactsUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly contactRepository: ContactRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(name: string): Promise<ContactsDto> {
    return this.transaction.run(async () => {
      const agent = await this.agentLookup.findNamed(name);
      const contacts = await this.contactRepository.findContacts(agent.name);
      return {
        name,
        scoped: await this.contactRepository.isScoped(agent.name),
        contacts: contacts.map((contact) => contact.value),
      };
    });
  }
}
