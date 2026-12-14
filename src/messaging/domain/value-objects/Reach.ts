import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { Address } from './Address';
import type { AgentName } from './AgentName';

// Whom an agent sees and may send to (ADR 0042). A scoped agent reaches itself and its contacts,
// none once its last contact is dropped; an agent that is not scoped reaches every agent that is
// not. Both judge a name before what any lookup found, so a refusal tells an agent nothing about
// the agents outside its reach.
export class Reach {
  private constructor(
    private readonly reaches: (name: string) => boolean,
    private readonly refusalFor: (address: Address) => DomainError,
  ) {}

  // The contacts come in name order, as the contact repository lists them.
  static ofScoped(caller: AgentName, contacts: AgentName[]): Reach {
    const names = contacts.map((contact) => contact.value);
    return new Reach(
      (name) => name === caller.value || names.includes(name),
      (address) => Reach.notContact(address, names),
    );
  }

  // The caller is not scoped, so it is never among the scoped agents: it always reaches itself.
  static ofUnscoped(scopedAgents: AgentName[]): Reach {
    const scoped = scopedAgents.map((agent) => agent.value);
    return new Reach(
      (name) => !scoped.includes(name),
      (address) => address.unknownRecipient(),
    );
  }

  private static notContact(address: Address, contacts: string[]): DomainError {
    const message =
      contacts.length === 0
        ? `You have no contacts, so you cannot send to "${address.value}" or any other agent.`
        : `You can send only to your contacts (${contacts.join(', ')}): "${address.value}" is not one of them.`;
    return DomainError.createConflict('recipient_not_contact', message);
  }

  sees(agent: AgentName): boolean {
    return this.reaches(agent.value);
  }

  checkAddressed(address: Address): void {
    this.refusalOf(address).fold(
      () => {},
      (refusal) => {
        throw refusal;
      },
    );
  }

  // The refusal a send to the address meets, or none when the agent reaches it.
  refusalOf(address: Address): Maybe<DomainError> {
    return this.reaches(address.value) ? Maybe.none() : Maybe.some(this.refusalFor(address));
  }
}
