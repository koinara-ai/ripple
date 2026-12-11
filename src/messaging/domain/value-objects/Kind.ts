import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0006: the declared purpose of a message. A conversation starts with a note, a question or
// a result; an answer is only ever a reply.
export type KindName = 'note' | 'question' | 'answer' | 'result';

// The send tool advertises these in its schema too (ADR 0017).
export const firstMessageKinds: KindName[] = ['note', 'question', 'result'];

const isFirstMessageKind = (value: string): value is KindName =>
  firstMessageKinds.some((kind) => kind === value);

export class Kind {
  private constructor(readonly value: KindName) {}

  static createForFirstMessage(value: string): Kind {
    if (value === 'answer') {
      throw DomainError.createValidation(
        'invalid_argument',
        'kind cannot be answer here: an answer is only ever a reply. Use reply to answer a question.',
        { argument: 'kind' },
      );
    }
    if (!isFirstMessageKind(value)) {
      throw DomainError.createValidation(
        'invalid_argument',
        'kind must be note, question or result.',
        { argument: 'kind' },
      );
    }
    return new Kind(value);
  }

  static create(value: string): Kind {
    return new Kind(value as KindName);
  }

  static fromPrimitives(value: KindName): Kind {
    return new Kind(value);
  }

  isQuestion(): boolean {
    return this.value === 'question';
  }

  toPrimitives(): KindName {
    return this.value;
  }
}
