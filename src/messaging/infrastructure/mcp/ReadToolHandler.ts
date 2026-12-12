import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ReadMessagesUseCase } from '@/messaging/application/ReadMessagesUseCase';
import { batchLimit } from '@/messaging/domain/services/unreadBatch';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import { messageSchema } from './messageSchemas';
import type { ToolCall } from './ToolCall';
import { readOptionalTextList, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `read` tool: the content of messages the caller sent or received. Those sent to it become
// read; reading never acknowledges (ADRs 0004 and 0014).
export class ReadToolHandler {
  static readonly definition = {
    title: 'Read',
    description:
      'Returns the content of messages you sent or received, and marks those sent to you read. Without ids, returns your oldest unread messages: up to 10, within 50,000 characters. With ids, returns those messages in the order given, and lists in not_returned the ones left out to stay within that size. Reading does not acknowledge: call acknowledge once you have handled a message.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string', pattern: messageIdFormat.source },
          minItems: 1,
          maxItems: batchLimit,
          uniqueItems: true,
          description: 'The ids of the messages to read. Leave it out for your oldest unread ones.',
        },
      },
      additionalProperties: false,
    }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        messages: { type: 'array', items: messageSchema },
        unread_left: { type: 'integer' },
        not_returned: { type: 'array', items: { type: 'string' } },
      },
      required: ['messages', 'unread_left'],
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  };

  constructor(private readonly readMessages: ReadMessagesUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['ids']);
      const result = await readOptionalTextList(args, 'ids').fold(
        () => this.readMessages.execute(caller, call.token),
        (ids) => this.readMessages.execute(caller, call.token, ids),
      );
      return toolSuccess(result);
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
