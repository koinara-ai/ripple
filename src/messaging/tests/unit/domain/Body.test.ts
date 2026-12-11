import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import { Body } from '../../../domain/value-objects/Body';

const refusalOf = (text: string): Record<string, unknown> => {
  try {
    Body.create(text);
    return { refusal: 'accepted' };
  } catch (error) {
    return error instanceof DomainError
      ? { refusal: error.code, ...error.details, message: error.message }
      : { refusal: 'unknown' };
  }
};

describe('Body', () => {
  it('keeps plain text of 1 to 20,000 characters exactly as sent', () => {
    const texts = ['x', 'Done.\n\t- tests pass  \n', '🙂 ok', 'y'.repeat(20_000)];

    const bodies = texts.map((text) => Body.create(text).toPrimitives());

    expect(bodies).toEqual(texts);
  });

  it('refuses a body over 20,000 characters as too long, naming the limit', () => {
    const text = 'y'.repeat(20_001);

    const refusal = refusalOf(text);

    expect(refusal).toEqual({
      refusal: 'body_too_long',
      limit: 20_000,
      message:
        'The body has 20001 characters, more than the limit of 20000. Put long evidence in a file or branch and send its path, or split the message.',
    });
  });

  it('refuses a body that is empty or only whitespace', () => {
    const texts = ['', ' \n\t '];

    const refusals = texts.map(refusalOf);

    expect(refusals).toMatchObject(
      texts.map(() => ({ refusal: 'invalid_argument', argument: 'body' })),
    );
  });

  it('refuses a lone surrogate, which is not well-formed Unicode', () => {
    const text = 'broken \uD83D here';

    const refusal = refusalOf(text);

    expect(refusal).toMatchObject({ refusal: 'invalid_argument', argument: 'body' });
  });

  it('refuses control characters other than tab and line feed', () => {
    const texts = ['nul\u0000', 'escape \u001b[2J', 'delete\u007f', 'next\u0085'];

    const refusals = texts.map(refusalOf);

    expect(refusals).toMatchObject(
      texts.map(() => ({ refusal: 'invalid_argument', argument: 'body' })),
    );
  });

  it('refuses a carriage return, saying to write line breaks as plain line feeds (ADR 0018)', () => {
    const text = 'line\r\nbreak';

    const refusal = refusalOf(text);

    expect(refusal).toEqual({
      refusal: 'invalid_argument',
      argument: 'body',
      message:
        'body holds the control character U+000D. Only tab and line feed are allowed: write line breaks as plain line feeds.',
    });
  });

  it('refuses a body that is too long before judging its characters', () => {
    const text = `\r${'y'.repeat(20_000)}`;

    const refusal = refusalOf(text);

    expect(refusal).toMatchObject({ refusal: 'body_too_long' });
  });
});
