import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { bodyLimit } from '@/messaging/domain/value-objects/Body';
import { idempotencyKeyFormat } from '@/messaging/domain/value-objects/IdempotencyKey';
import { kindNames } from '@/messaging/domain/value-objects/Kind';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import { receiptSchema } from './messageSchemas';
import type { ToolCall } from './ToolCall';
import { readOptionalText, readText, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `reply` tool: answers a message the caller received, back to its sender and in its
// conversation, and acknowledges it (ADRs 0006 and 0014). The recipient is derived, never given.
export class ReplyToolHandler {
  static readonly definition = {
    title: 'Reply',
    description:
      'Replies to a message in its conversation: to one you received, the reply goes to its sender and acknowledges it; to one you sent, it goes on to its recipient. Use kind answer to answer a question you received. The receipt means the reply is stored, not that the agent read it.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        message: {
          type: 'string',
          pattern: messageIdFormat.source,
          description: 'The id of the message you sent or received and reply to.',
        },
        kind: {
          type: 'string',
          enum: kindNames,
          description:
            'note informs or hands over work, question owes you one answer, answer answers the question you reply to, result reports the outcome of work with its evidence.',
        },
        body: {
          type: 'string',
          minLength: 1,
          description: `Plain text, at most ${bodyLimit} UTF-16 code units (an emoji counts 2). Line breaks are line feeds.`,
        },
        idempotency_key: {
          type: 'string',
          pattern: idempotencyKeyFormat.source,
          description:
            'Your label for this reply. Replying again with the same key stores nothing new.',
        },
      },
      required: ['message', 'kind', 'body'],
      additionalProperties: false,
    }),
    outputSchema: toolSchema(receiptSchema),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  };

  constructor(private readonly replyToMessage: ReplyToMessageUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['message', 'kind', 'body', 'idempotency_key']);
      const request = {
        replier: caller,
        token: call.token,
        message: readText(args, 'message'),
        kind: readText(args, 'kind'),
        body: readText(args, 'body'),
      };
      const receipt = await readOptionalText(args, 'idempotency_key').fold(
        () => this.replyToMessage.execute(request),
        (idempotencyKey) => this.replyToMessage.execute({ ...request, idempotencyKey }),
      );
      return toolSuccess(receipt);
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
