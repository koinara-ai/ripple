import { describe, expect, it } from 'bun:test';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { invalidArgumentForm } from './invalidArgumentForm';
import { refusalOf } from './refusalOf';

const refusalOfFirstKind = (value: string) => refusalOf(() => Kind.createForFirstMessage(value));

describe('Kind', () => {
  it('starts a conversation as a note, a question or a result', () => {
    const values = ['note', 'question', 'result'];

    const kinds = values.map((value) => Kind.createForFirstMessage(value).toPrimitives());

    expect(kinds).toEqual(['note', 'question', 'result']);
  });

  it('refuses an answer as the start of a conversation, because an answer is only ever a reply', () => {
    const value = 'answer';

    const refusal = refusalOfFirstKind(value);

    expect(refusal).toEqual({
      refusal: 'invalid_argument',
      argument: 'kind',
      message:
        'kind cannot be answer here: an answer is only ever a reply. Use reply to answer a question.',
    });
  });

  it('refuses a kind that Ripple does not know, compared exactly', () => {
    const values = ['task', 'Note', ''];

    const refusals = values.map(refusalOfFirstKind);

    expect(refusals).toMatchObject(
      values.map(() => ({
        refusal: 'invalid_argument',
        argument: 'kind',
        message: invalidArgumentForm('kind'),
      })),
    );
  });

  it('tells whether it is a question', () => {
    const kinds = ['note', 'question', 'result'].map((value) => Kind.createForFirstMessage(value));

    const questions = kinds.map((kind) => kind.isQuestion());

    expect(questions).toEqual([false, true, false]);
  });

  it('tells whether it is a note or an answer', () => {
    const kinds = ['note', 'question', 'answer', 'result'].map((value) => Kind.create(value));

    const notesOrAnswers = kinds.map((kind) => kind.isNoteOrAnswer());

    expect(notesOrAnswers).toEqual([true, false, true, false]);
  });

  it('names any of the four kinds for a reply or a search', () => {
    const values = ['note', 'question', 'answer', 'result'];

    const kinds = values.map((value) => Kind.create(value).toPrimitives());

    expect(kinds).toEqual(['note', 'question', 'answer', 'result']);
  });

  it('refuses any other kind for a reply or a search, compared exactly', () => {
    const values = ['task', 'Answer', ''];

    const refusals = values.map((value) => refusalOf(() => Kind.create(value)));

    expect(refusals).toEqual(
      values.map(() => ({
        refusal: 'invalid_argument',
        argument: 'kind',
        message: invalidArgumentForm('kind'),
      })),
    );
  });
});
