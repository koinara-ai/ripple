import { DomainError } from '@/shared/domain/DomainError';

// ADR 0006: the declared purpose of a message. A conversation starts with a note, a question or
// a result; an answer is only ever a reply.
export type KindName = 'note' | 'question' | 'answer' | 'result';

// The send, reply and search tools advertise these in their schemas too (ADR 0017).
export const kindNames: readonly KindName[] = ['note', 'question', 'answer', 'result'];
export const firstMessageKinds: readonly KindName[] = ['note', 'question', 'result'];

const isFirstMessageKind = (value: string): value is KindName =>
  firstMessageKinds.some((kind) => kind === value);

const isKindName = (value: string): value is KindName => kindNames.some((kind) => kind === value);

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

  // Any of the four kinds, as a reply or a search names them (ADR 0027).
  static create(value: string): Kind {
    if (!isKindName(value)) {
      throw DomainError.createValidation(
        'invalid_argument',
        'kind must be note, question, answer or result.',
        { argument: 'kind' },
      );
    }
    return new Kind(value);
  }

  static fromPrimitives(value: KindName): Kind {
    return new Kind(value);
  }

  equals(other: Kind): boolean {
    return this.value === other.value;
  }

  isQuestion(): boolean {
    return this.value === 'question';
  }

  isAnswer(): boolean {
    return this.value === 'answer';
  }

  isResult(): boolean {
    return this.value === 'result';
  }

  // The kinds a wait with acknowledge closes on return; questions and results stay open (ADR 0008).
  isNoteOrAnswer(): boolean {
    return this.value === 'note' || this.value === 'answer';
  }

  toPrimitives(): KindName {
    return this.value;
  }
}
