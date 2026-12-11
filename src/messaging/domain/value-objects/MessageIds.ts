import { DomainError } from '@/shared/domain/DomainError';
import { MessageId, messageIdDescription } from './MessageId';

// The messages a call names (ADR 0004): one at least, at most the tool's limit, each named once.
export class MessageIds {
  private constructor(private readonly ids: MessageId[]) {}

  static create(values: string[], limit: number): MessageIds {
    if (values.length === 0 || values.length > limit) {
      throw DomainError.createValidation(
        'invalid_argument',
        `ids must hold 1 to ${limit} message ids.`,
        { argument: 'ids' },
      );
    }
    const repeated = values.find((value, position) => values.indexOf(value) !== position);
    if (repeated !== undefined) {
      throw DomainError.createValidation(
        'invalid_argument',
        `ids names ${repeated} more than once: name each message once.`,
        { argument: 'ids' },
      );
    }
    const malformed = values.find((value) => !MessageId.isWellFormed(value));
    if (malformed !== undefined) {
      throw DomainError.createValidation(
        'invalid_argument',
        `ids holds "${malformed}", which is not a message id: ${messageIdDescription}.`,
        { argument: 'ids' },
      );
    }
    // Stryker disable next-line StringLiteral: every value was checked as a message id above, so create never refuses here
    return new MessageIds(values.map((value) => MessageId.create(value, 'ids')));
  }

  list(): MessageId[] {
    return [...this.ids];
  }
}
