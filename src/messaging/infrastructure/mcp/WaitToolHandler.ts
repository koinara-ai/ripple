import type { CallToolResult } from '@modelcontextprotocol/server';
import type { WaitForNewsUseCase } from '@/messaging/application/WaitForNewsUseCase';
import {
  defaultWaitSeconds,
  longestWaitSeconds,
} from '@/messaging/domain/value-objects/WaitTimeout';
import { messageSchema, messageSummarySchema } from './messageSchemas';
import type { ToolCall } from './ToolCall';
import { readOptionalNumber, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `wait` tool: the caller's news, held until some arrives or the timeout passes. The messages
// it returns become read, and it never acknowledges (ADRs 0008 and 0014).
export class WaitToolHandler {
  static readonly definition = {
    title: 'Wait',
    description:
      'Returns your news: your oldest unread messages, as read returns them and now read, the abandoned questions you have not been told about yet, and how many unread messages are left. When you have none, holds the call until news arrives or timeout_seconds pass, then returns empty lists. 0 checks without waiting. Waiting never acknowledges.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        timeout_seconds: {
          type: 'integer',
          minimum: 0,
          maximum: longestWaitSeconds,
          default: defaultWaitSeconds,
          description: `How long to wait for news when there is none, in seconds. ${defaultWaitSeconds} by default.`,
        },
      },
      additionalProperties: false,
    }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        messages: { type: 'array', items: messageSchema },
        abandoned: { type: 'array', items: messageSummarySchema },
        unread_left: { type: 'integer' },
      },
      required: ['messages', 'abandoned', 'unread_left'],
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  };

  constructor(private readonly waitForNews: WaitForNewsUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['timeout_seconds']);
      const timeoutSeconds = readOptionalNumber(args, 'timeout_seconds');
      const news = await this.waitForNews.execute(
        {
          waiter: caller,
          token: call.token,
          ...timeoutSeconds.fold(
            () => ({}),
            (seconds) => ({ timeoutSeconds: seconds }),
          ),
        },
        call.abort,
      );
      return toolSuccess(news);
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
