import type { CallToolResult } from '@modelcontextprotocol/server';
import type { SearchMessagesUseCase } from '@/messaging/application/SearchMessagesUseCase';
import { agentNameFormat } from '@/messaging/domain/value-objects/AgentName';
import { kindNames } from '@/messaging/domain/value-objects/Kind';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import { searchTextLimit } from '@/messaging/domain/value-objects/SearchText';
import { messageSummarySchema } from './messageSchemas';
import { readOptionalText, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `search` tool: the caller's messages by words of the body, sender and kind, newest first,
// without content. It changes nothing (ADRs 0004, 0014 and 0027).
export class SearchToolHandler {
  static readonly definition = {
    title: 'Search',
    description:
      'Finds messages you sent or received, newest first, without their content: those whose body holds every word of text (ignoring case), sent by from, of the given kind. Give at least one of text, from and kind. Up to 50, with next_cursor when more follow. Changes nothing. Use read with their ids for the content.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        text: {
          type: 'string',
          minLength: 1,
          description: `Words the body must hold, each anywhere and in any order, ignoring case. No phrases or wildcards. At most ${searchTextLimit} UTF-16 code units (an emoji counts 2).`,
        },
        from: {
          type: 'string',
          pattern: agentNameFormat.source,
          description: 'The agent name of the sender. agents lists them.',
        },
        kind: {
          type: 'string',
          enum: kindNames,
          description: 'Only messages of this kind.',
        },
        cursor: {
          type: 'string',
          pattern: messageIdFormat.source,
          description: 'The next_cursor of the previous page.',
        },
      },
      additionalProperties: false,
    }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        messages: { type: 'array', items: messageSummarySchema },
        next_cursor: { type: 'string' },
      },
      required: ['messages'],
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  };

  constructor(private readonly searchMessages: SearchMessagesUseCase) {}

  async handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['text', 'from', 'kind', 'cursor']);
      const absent = () => ({});
      const found = await this.searchMessages.execute({
        agent: caller,
        ...readOptionalText(args, 'text').fold(absent, (text) => ({ text })),
        ...readOptionalText(args, 'from').fold(absent, (from) => ({ from })),
        ...readOptionalText(args, 'kind').fold(absent, (kind) => ({ kind })),
        ...readOptionalText(args, 'cursor').fold(absent, (cursor) => ({ cursor })),
      });
      return toolSuccess(found);
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
