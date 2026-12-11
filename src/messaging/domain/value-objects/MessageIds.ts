import { DomainError } from '../../../shared/domain/DomainError';
import { MessageId } from './MessageId';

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
    return new MessageIds(values.map((value) => MessageId.create(value, 'ids')));
  }

  list(): MessageId[] {
    return [...this.ids];
  }
}
