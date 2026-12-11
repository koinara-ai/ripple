import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0001: 1 to 32 characters, lowercase letters, digits and `-`, starting with a letter
// and not ending with `-`. Compared exactly, never folded. `@` stays free for later address forms.
const agentNameFormat = /^[a-z]([a-z0-9-]{0,30}[a-z0-9])?$/;
const reservedNames = ['ripple'];

export class AgentName {
  private constructor(readonly value: string) {}

  static create(value: string): AgentName {
    if (!agentNameFormat.test(value)) {
      throw DomainError.createValidation(
        'invalid_argument',
        `"${value}" is not a valid agent name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".`,
        { argument: 'name' },
      );
    }
    if (reservedNames.includes(value)) {
      throw DomainError.createValidation('invalid_argument', `"${value}" is a reserved name.`, {
        argument: 'name',
      });
    }
    return new AgentName(value);
  }

  equals(other: AgentName): boolean {
    return this.value === other.value;
  }

  toPrimitives(): string {
    return this.value;
  }
}
