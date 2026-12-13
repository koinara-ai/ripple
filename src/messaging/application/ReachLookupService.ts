import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Reach } from '@/messaging/domain/value-objects/Reach';

// The reach of an agent, read in the caller's transaction (ADR 0042). A scoped agent needs only its
// contacts; any other agent needs the list of the scoped agents.
export class ReachLookupService {
  constructor(private readonly contactRepository: ContactRepository) {}

  async reachOf(agent: AgentName): Promise<Reach> {
    if (await this.contactRepository.isScoped(agent)) {
      return Reach.ofScoped(agent, await this.contactRepository.findContacts(agent));
    }
    return Reach.ofUnscoped(await this.contactRepository.findScoped());
  }
}
