import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0006: the declared purpose of a message. A conversation starts with a note, a question or
// a result; an answer is only ever a reply.
export type KindName = 'note' | 'question' | 'answer' | 'result';

// The send and reply tools advertise these in their schemas too (ADR 0017).
export const firstMessageKinds: KindName[] = ['note', 'question', 'result'];
export const replyKinds: KindName[] = ['note', 'question', 'answer', 'result'];

const isFirstMessageKind = (value: string): value is KindName =>
  firstMessageKinds.some((kind) => kind === value);

const isReplyKind = (value: string): value is KindName => replyKinds.some((kind) => kind === value);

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

  static createForReply(value: string): Kind {
    if (!isReplyKind(value)) {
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

  isQuestion(): boolean {
    return this.value === 'question';
  }

  isAnswer(): boolean {
    return this.value === 'answer';
  }

  isResult(): boolean {
    return this.value === 'result';
  }

  toPrimitives(): KindName {
    return this.value;
  }
}
