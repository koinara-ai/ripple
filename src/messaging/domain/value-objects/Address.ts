import { DomainError } from '@/shared/domain/DomainError';
import type { Maybe } from '@/shared/domain/Maybe';
import { AgentName } from './AgentName';

// ADR 0001: in this version an address is an agent's name. `@` is kept for `<name>@<daemon>` and
// for a later group address, so any address that holds one is refused until they exist.
export class Address {
  private constructor(readonly value: string) {}

  static create(value: string): Address {
    if (value.includes('@')) {
      throw DomainError.createValidation(
        'address_unsupported',
        'Ripple does not support addresses with "@" yet. Send to an agent name: agents lists them.',
      );
    }
    return new Address(value);
  }

  // One wording for a name no agent has and a name outside an unscoped caller's reach, so the
  // refusal never tells them apart (ADR 0042).
  unknownRecipient(): DomainError {
    return DomainError.createNotFound(
      'recipient_unknown',
      `No agent is named "${this.value}". Call agents for the names you can send to.`,
    );
  }

  agentName(): Maybe<AgentName> {
    return AgentName.parse(this.value);
  }
}
