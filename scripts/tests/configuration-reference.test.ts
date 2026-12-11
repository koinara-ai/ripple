import { describe, expect, it } from 'bun:test';
import { referenceProblems } from '../configuration-reference';

const schema = {
  properties: {
    version: { type: 'integer' },
    daemon: { type: 'object', properties: { port: {}, wake: {} } },
    agent: { type: 'array', items: { type: 'object', properties: { name: {} } } },
  },
};

const page = (...headings: string[]) =>
  `# Configuration file\n\nIntro.\n\n${headings.join('\n\nText.\n\n')}\n`;

const complete = [
  '## `version`',
  '## `[daemon]`',
  '### `port`',
  '### `wake`',
  '## `[[agent]]`',
  '### `name`',
];

describe('The reference page of the configuration file', () => {
  it('has no problem when it has one entry per key, in the order of the schema', () => {
    const problems = referenceProblems(schema, page(...complete));

    expect(problems).toEqual([]);
  });

  it('names an entry the page lacks', () => {
    const problems = referenceProblems(
      schema,
      page(...complete.filter((heading) => heading !== '### `wake`')),
    );

    expect(problems).toEqual(['The page has no entry ### `wake`.']);
  });

  it('names an entry for a key the schema does not have', () => {
    const problems = referenceProblems(schema, page(...complete, '### `colour`'));

    expect(problems).toEqual(['The page has an entry ### `colour`, which names no key.']);
  });

  it('says when the entries are out of the order of the schema', () => {
    const problems = referenceProblems(
      schema,
      page('## `[daemon]`', ...complete.filter((heading) => heading !== '## `[daemon]`')),
    );

    expect(problems).toEqual([
      `The entries are not in the order of the schema: ${complete.join(', ')}.`,
    ]);
  });

  it('ignores a heading that is not an entry', () => {
    const problems = referenceProblems(schema, page(...complete, '## Errors', '#### `example`'));

    expect(problems).toEqual([]);
  });

  it('gives a top-level list of values a plain entry', () => {
    const listSchema = { properties: { tags: { type: 'array', items: { type: 'string' } } } };

    const problems = referenceProblems(listSchema, page('## `tags`'));

    expect(problems).toEqual([]);
  });
});
