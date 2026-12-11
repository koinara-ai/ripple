import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import { Kind } from '../../../domain/value-objects/Kind';

const refusalOf = (value: string): Record<string, unknown> => {
  try {
    Kind.createForFirstMessage(value);
    return { refusal: 'accepted' };
  } catch (error) {
    return error instanceof DomainError
      ? { refusal: error.code, ...error.details, message: error.message }
      : { refusal: 'unknown' };
  }
};

describe('Kind', () => {
  it('starts a conversation as a note, a question or a result', () => {
    const values = ['note', 'question', 'result'];

    const kinds = values.map((value) => Kind.createForFirstMessage(value).toPrimitives());

    expect(kinds).toEqual(['note', 'question', 'result']);
  });

  it('refuses an answer as the start of a conversation, because an answer is only ever a reply', () => {
    const value = 'answer';

    const refusal = refusalOf(value);

    expect(refusal).toEqual({
      refusal: 'invalid_argument',
      argument: 'kind',
      message:
        'kind cannot be answer here: an answer is only ever a reply. Use reply to answer a question.',
    });
  });

  it('refuses a kind that Ripple does not know, compared exactly', () => {
    const values = ['task', 'Note', ''];

    const refusals = values.map(refusalOf);

    expect(refusals).toMatchObject(
      values.map(() => ({ refusal: 'invalid_argument', argument: 'kind' })),
    );
  });

  it('tells whether it is a question', () => {
    const kinds = ['note', 'question', 'result'].map((value) => Kind.createForFirstMessage(value));

    const questions = kinds.map((kind) => kind.isQuestion());

    expect(questions).toEqual([false, true, false]);
  });

  it('replies as any kind, an answer included', () => {
    const values = ['note', 'question', 'answer', 'result'];

    const kinds = values.map((value) => Kind.createForReply(value).toPrimitives());

    expect(kinds).toEqual(['note', 'question', 'answer', 'result']);
  });

  it('refuses a reply of a kind that Ripple does not know, naming the four kinds', () => {
    const values = ['task', 'Answer', ''];

    const refusals = values.map((value) => {
      try {
        return Kind.createForReply(value).toPrimitives();
      } catch (error) {
        return error instanceof DomainError
          ? { refusal: error.code, ...error.details, message: error.message }
          : 'unknown';
      }
    });

    expect(refusals).toEqual(
      values.map(() => ({
        refusal: 'invalid_argument',
        argument: 'kind',
        message: 'kind must be note, question, answer or result.',
      })),
    );
  });
});
