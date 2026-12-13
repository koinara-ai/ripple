import { describe, expect, it } from 'bun:test';
import { SearchText } from '@/messaging/domain/value-objects/SearchText';
import { refusalOf } from './refusalOf';

const refusalOfText = (text: string) => refusalOf(() => SearchText.create(text));

describe('SearchText', () => {
  it('finds a body that holds its word', () => {
    const text = SearchText.create('parser');

    const found = text.isFoundIn('Build the parser first.');

    expect(found).toBe(true);
  });

  it('needs every word, in any order', () => {
    const text = SearchText.create('migration  store\tschema');

    const found = [
      text.isFoundIn('The schema of the store needs a migration.'),
      text.isFoundIn('The store needs a migration.'),
    ];

    expect(found).toEqual([true, false]);
  });

  it('ignores case, beyond ASCII too', () => {
    const texts = [SearchText.create('Migration'), SearchText.create('École')];

    const found = [
      texts[0]?.isFoundIn('RUN THE MIGRATION.'),
      texts[1]?.isFoundIn("Le plan de l'école."),
    ];

    expect(found).toEqual([true, true]);
  });

  it('compares in lower case, so ß stays apart from ss', () => {
    const text = SearchText.create('ß');

    const found = text.isFoundIn('Strasse');

    expect(found).toBe(false);
  });

  it('finds a word inside a longer one', () => {
    const text = SearchText.create('Repository');

    const found = text.isFoundIn('Change SqliteMessageRepository first.');

    expect(found).toBe(true);
  });

  it('matches the composed and decomposed forms of a letter', () => {
    const composed = 'caf\u00e9';
    const decomposed = 'cafe\u0301';

    const found = [
      SearchText.create(composed).isFoundIn(`Meet at the ${decomposed}.`),
      SearchText.create(decomposed).isFoundIn(`Meet at the ${composed}.`),
    ];

    expect(found).toEqual([true, true]);
  });

  it('folds a final sigma on both sides, in the text and in the body', () => {
    const found = [
      SearchText.create('ΠΡΟΣ').isFoundIn('ΤΟ ΠΡΟΣΩΠΙΚΟ ΕΙΝΑΙ ΕΤΟΙΜΟ.'),
      SearchText.create('προσ').isFoundIn('ΠΡΟΣ ΤΟ ΣΠΙΤΙ.'),
    ];

    expect(found).toEqual([true, true]);
  });

  it('refuses text that is empty or only whitespace', () => {
    const texts = ['', ' \n\t '];

    const refusals = texts.map(refusalOfText);

    expect(refusals).toEqual(
      texts.map(() => ({
        refusal: 'invalid_argument',
        argument: 'text',
        message: 'text must hold at least one character that is not whitespace.',
      })),
    );
  });

  it('treats quotes as part of a word', () => {
    const text = SearchText.create('"parser');

    const found = [text.isFoundIn('Say "parser" twice.'), text.isFoundIn('Say parser twice.')];

    expect(found).toEqual([true, false]);
  });

  it('counts UTF-16 code units toward the limit, so 100 emoji fit and 101 do not', () => {
    const texts = ['😀'.repeat(100), '😀'.repeat(101)];

    const refusals = texts.map(refusalOfText);

    expect(refusals).toEqual([
      { refusal: 'accepted' },
      {
        refusal: 'invalid_argument',
        argument: 'text',
        message: 'text has 202 UTF-16 code units, more than the limit of 200.',
      },
    ]);
  });

  it('refuses text over 200 UTF-16 code units, and takes 200', () => {
    const texts = ['y'.repeat(201), 'y'.repeat(200)];

    const refusals = texts.map(refusalOfText);

    expect(refusals).toEqual([
      {
        refusal: 'invalid_argument',
        argument: 'text',
        message: 'text has 201 UTF-16 code units, more than the limit of 200.',
      },
      { refusal: 'accepted' },
    ]);
  });
});
