import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

// ADR 0001: 1 to 32 characters, lowercase letters, digits and `-`, starting with a letter
// and not ending with `-`. Compared exactly, never folded. `@` stays free for later address forms.
// The search tool advertises the format in its schema too (ADR 0017).
export const agentNameFormat = /^[a-z]([a-z0-9-]{0,30}[a-z0-9])?$/;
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

  // A name that is malformed or reserved names no agent: lookups answer "unknown", not "invalid".
  static parse(value: string): Maybe<AgentName> {
    return agentNameFormat.test(value) && !reservedNames.includes(value)
      ? Maybe.some(new AgentName(value))
      : Maybe.none();
  }

  // A stored name was checked when its agent was registered.
  static fromPrimitives(value: string): AgentName {
    return new AgentName(value);
  }

  equals(other: AgentName): boolean {
    return this.value === other.value;
  }

  toPrimitives(): string {
    return this.value;
  }
}
