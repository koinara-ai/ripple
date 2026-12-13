import { DomainError } from '@/shared/domain/DomainError';

// The contacts the operator sets for an agent (ADR 0042): never the agent itself, and no name
// twice. Names stay as given, so one no agent has, well formed or not, is refused when looked up.
export class Contacts {
  private constructor(private readonly names: string[]) {}

  static create(agent: string, names: string[]): Contacts {
    if (names.includes(agent)) {
      throw DomainError.createValidation(
        'invalid_argument',
        `contacts names ${agent} itself: an agent is always within its own reach.`,
        { argument: 'contacts' },
      );
    }
    const repeated = names.find((name, index) => names.indexOf(name) !== index);
    if (repeated !== undefined) {
      throw DomainError.createValidation('invalid_argument', `contacts names ${repeated} twice.`, {
        argument: 'contacts',
      });
    }
    return new Contacts(names);
  }

  toPrimitives(): string[] {
    return [...this.names];
  }
}
