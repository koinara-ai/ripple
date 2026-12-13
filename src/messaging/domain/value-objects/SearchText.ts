import { DomainError } from '@/shared/domain/DomainError';

// ADR 0027: the words of a search. A body holds them when it contains every word as a substring,
// in any order, ignoring case: both sides are compared in NFC and lower case, beyond ASCII too.
// No phrase, no wildcard: quotes and other symbols are part of a word.
// The search tool advertises the limit in its schema too (ADR 0017).
export const searchTextLimit = 200;

const invalidText = (message: string) =>
  DomainError.createValidation('invalid_argument', message, { argument: 'text' });

// toLowerCase turns a word-final capital sigma into ς, so "ΠΡΟΣ" would miss "ΠΡΟΣΩΠΙΚΟ": one σ for both.
const folded = (text: string) => text.normalize('NFC').toLowerCase().replaceAll('ς', 'σ');

export class SearchText {
  private constructor(private readonly words: string[]) {}

  static create(value: string): SearchText {
    if (value.length > searchTextLimit) {
      throw invalidText(
        `text has ${value.length} UTF-16 code units, more than the limit of ${searchTextLimit}.`,
      );
    }
    if (value.trim() === '') {
      throw invalidText('text must hold at least one character that is not whitespace.');
    }
    // Stryker disable next-line Regex,MethodExpression: extra whitespace only adds empty words, which every body holds
    return new SearchText(folded(value).trim().split(/\s+/));
  }

  isFoundIn(body: string): boolean {
    const foldedBody = folded(body);
    return this.words.every((word) => foldedBody.includes(word));
  }
}
