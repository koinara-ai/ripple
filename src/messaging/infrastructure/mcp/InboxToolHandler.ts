import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ListInboxUseCase } from '@/messaging/application/ListInboxUseCase';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import { messageSummarySchema } from './messageSchemas';
import { readOptionalText, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `inbox` tool: the caller's open messages, oldest first, without content. It changes nothing
// (ADRs 0004 and 0014).
export class InboxToolHandler {
  static readonly definition = {
    title: 'Inbox',
    description:
      'Lists your open messages, oldest first, without their content: up to 100, with open counting them all and next_cursor when more follow. Changes nothing. Use read for the content.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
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
        open: { type: 'integer' },
        next_cursor: { type: 'string' },
      },
      required: ['messages', 'open'],
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  };

  constructor(private readonly listInbox: ListInboxUseCase) {}

  async handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['cursor']);
      const inbox = await readOptionalText(args, 'cursor').fold(
        () => this.listInbox.execute(caller),
        (cursor) => this.listInbox.execute(caller, cursor),
      );
      return toolSuccess(inbox);
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
