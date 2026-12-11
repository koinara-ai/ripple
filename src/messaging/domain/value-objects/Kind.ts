import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0006: the declared purpose of a message. A conversation starts with a note, a question or
// a result; an answer is only ever a reply.
export type KindName = 'note' | 'question' | 'answer' | 'result';

const startingKinds: KindName[] = ['note', 'question', 'result'];

const isStartingKind = (value: string): value is KindName =>
  startingKinds.some((kind) => kind === value);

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
    if (!isStartingKind(value)) {
      throw DomainError.createValidation(
        'invalid_argument',
        'kind must be note, question or result.',
        { argument: 'kind' },
      );
    }
    return new Kind(value);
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
