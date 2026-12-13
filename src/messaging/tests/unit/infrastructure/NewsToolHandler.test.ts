import { describe, expect, it } from 'bun:test';
import { NewsToolHandler } from '@/messaging/infrastructure/mcp/NewsToolHandler';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';

const schemaOf = (schema: NewsToolHandler['definition']['inputSchema']) =>
  schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' });

describe('The news tool', () => {
  it('advertises no argument, a result of counts or null with replaced, and a read-only hint', () => {
    const { definition } = new NewsToolHandler(inMemoryUseCases().awaitNews);

    expect({
      title: definition.title,
      description: definition.description,
      input: schemaOf(definition.inputSchema),
      output: schemaOf(definition.outputSchema),
      annotations: definition.annotations,
    }).toEqual({
      title: 'News',
      description:
        'For a wake path that runs inside your session, such as a hook or an extension; an agent uses wait instead. Holds the call until you have news, then returns how much, marking nothing. Returns news null when a newer news call of yours replaced it (replaced true: stop calling) or the daemon stops.',
      input: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        type: 'object',
        properties: {
          news: {
            type: ['object', 'null'],
            properties: { unread: { type: 'integer' }, other: { type: 'integer' } },
            required: ['unread', 'other'],
          },
          replaced: { type: 'boolean' },
        },
        required: ['news', 'replaced'],
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    });
  });
});
