import type { WaitForNewsUseCase } from '@/messaging/application/WaitForNewsUseCase';
import {
  defaultWaitSeconds,
  longestWaitSeconds,
} from '@/messaging/domain/value-objects/WaitTimeout';
import type { McpTool } from './McpTool';
import { messageSchema, messageSummarySchema } from './messageSchemas';
import type { ToolCall } from './ToolCall';
import { readOptionalBoolean, readOptionalNumber } from './toolArguments';
import { toolSchema } from './toolResults';

// The `wait` tool: the caller's news, held until some arrives or the timeout passes. The messages
// it returns become read; with acknowledge, its notes and answers are acknowledged too (ADRs 0008
// and 0014, amended).
export class WaitToolHandler implements McpTool {
  readonly definition = {
    title: 'Wait',
    description:
      'Returns your news: your oldest unread messages, as read returns them and now read, the abandoned questions you have not been told about yet, the holds and rejections of messages you sent that you have not been told about yet, and how many unread messages are left. When you have none, holds the call until news arrives or timeout_seconds pass, then returns empty lists. 0 checks without waiting. With acknowledge true, also acknowledges the notes and answers it returns; questions and results stay open until you reply or acknowledge.',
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
        acknowledge: {
          type: 'boolean',
          default: false,
          description: 'true also acknowledges the notes and answers returned.',
        },
      },
      additionalProperties: false,
    }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        messages: { type: 'array', items: messageSchema },
        abandoned: { type: 'array', items: messageSummarySchema },
        held: {
          type: 'array',
          items: {
            ...messageSummarySchema,
            properties: {
              ...messageSummarySchema.properties,
              hook: { type: 'string' },
              reason: { type: 'string' },
            },
          },
        },
        unread_left: { type: 'integer' },
      },
      required: ['messages', 'abandoned', 'held', 'unread_left'],
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  };

  constructor(private readonly waitForNews: WaitForNewsUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<Record<string, unknown>> {
    const timeoutSeconds = readOptionalNumber(args, 'timeout_seconds');
    const acknowledge = readOptionalBoolean(args, 'acknowledge');
    const news = await this.waitForNews.execute(
      {
        waiter: caller,
        token: call.token,
        ...timeoutSeconds.fold(
          () => ({}),
          (seconds) => ({ timeoutSeconds: seconds }),
        ),
        ...acknowledge.fold(
          () => ({}),
          (value) => ({ acknowledge: value }),
        ),
      },
      call.abort,
    );
    return news;
  }
}
