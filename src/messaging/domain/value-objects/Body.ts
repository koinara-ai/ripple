import { DomainError } from '@/shared/domain/DomainError';

// ADR 0018: plain text for a model to read, stored exactly as sent. At most 20,000 UTF-16 code
// units, so one message always fits a 50,000-character result. No control character but tab and
// line feed, because `ripple inspect message` prints bodies on the operator's terminal.
// The tools advertise the limit in their schemas too (ADR 0017).
export const bodyLimit = 20_000;

const invalidBody = (message: string) =>
  DomainError.createValidation('invalid_argument', message, { argument: 'body' });

const codePointOf = (character: string) =>
  `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

export class Body {
  private constructor(readonly value: string) {}

  static create(value: string): Body {
    const forbiddenControlCharacter = /(?![\t\n])\p{Cc}/u;
    if (value.length > bodyLimit) {
      throw DomainError.createValidation(
        'body_too_long',
        `The body has ${value.length} UTF-16 code units, more than the limit of ${bodyLimit}. Put long evidence in a file or branch and send its path, or split the message.`,
        { limit: bodyLimit },
      );
    }
    if (value.trim() === '') {
      throw invalidBody('body must hold at least one character that is not whitespace.');
    }
    if (!value.isWellFormed()) {
      throw invalidBody('body must be well-formed Unicode: it holds a lone surrogate.');
    }
    const control = forbiddenControlCharacter.exec(value);
    if (control !== null) {
      throw invalidBody(
        `body holds the control character ${codePointOf(control[0])}. Only tab and line feed are allowed: write line breaks as plain line feeds.`,
      );
    }
    return new Body(value);
  }

  // A stored body was checked when it was sent, under the rules of that release.
  static fromPrimitives(value: string): Body {
    return new Body(value);
  }

  toPrimitives(): string {
    return this.value;
  }
}
