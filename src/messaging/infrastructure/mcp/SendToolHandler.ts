import type { CallToolResult, JsonSchemaType } from '@modelcontextprotocol/server';
import type { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { recipientLimit } from '@/messaging/domain/value-objects/Addresses';
import { bodyLimit } from '@/messaging/domain/value-objects/Body';
import { idempotencyKeyFormat } from '@/messaging/domain/value-objects/IdempotencyKey';
import { firstMessageKinds } from '@/messaging/domain/value-objects/Kind';
import { receiptSchema } from './messageSchemas';
import type { ToolCall } from './ToolCall';
import {
  readOptionalText,
  readText,
  readTextOrTextList,
  refuseUnknownArguments,
} from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// A send to one name answers its receipt; a send to a list answers `receipts`. One object root
// carries both, and `anyOf` of `required` says which fields a result always has (ADR 0026).
const sendResultSchema: JsonSchemaType = {
  type: 'object',
  properties: {
    ...receiptSchema.properties,
    receipts: { type: 'array', items: receiptSchema },
  },
  anyOf: [{ required: receiptSchema.required ?? [] }, { required: ['receipts'] }],
};

// The `send` tool: starts a conversation with a note, a question or a result (ADR 0014). The
// sender is the agent whose token signed the request, never an argument (ADR 0002). `to` names one
// agent or several, and the result follows its form (ADR 0026).
export class SendToolHandler {
  static readonly definition = {
    title: 'Send',
    description:
      'Starts a conversation: sends a note, a question or a result to one agent or several. The receipt means the message is stored, not that the agent read it. To answer or reply to a message you received, use reply.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        to: {
          anyOf: [
            { type: 'string' },
            {
              type: 'array',
              items: { type: 'string' },
              minItems: 1,
              maxItems: recipientLimit,
              uniqueItems: true,
            },
          ],
          description: `The agent name of the recipient, or a list of 1 to ${recipientLimit} distinct names: each gets its own message, and the result then holds one receipt each. agents lists the names.`,
        },
        kind: {
          type: 'string',
          enum: firstMessageKinds,
          description:
            'note informs or hands over work, question owes you one answer, result reports the outcome of work with its evidence.',
        },
        body: {
          type: 'string',
          minLength: 1,
          maxLength: bodyLimit,
          description: `Plain text, at most ${bodyLimit} characters. Line breaks are line feeds.`,
        },
        idempotency_key: {
          type: 'string',
          pattern: idempotencyKeyFormat.source,
          description:
            'Your label for this message. Sending again with the same key stores nothing new.',
        },
      },
      required: ['to', 'kind', 'body'],
      additionalProperties: false,
    }),
    outputSchema: toolSchema(sendResultSchema),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  };

  constructor(private readonly sendMessage: SendMessageUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['to', 'kind', 'body', 'idempotency_key']);
      const to = readTextOrTextList(args, 'to');
      const request = {
        sender: caller,
        token: call.token,
        to: [to].flat(),
        kind: readText(args, 'kind'),
        body: readText(args, 'body'),
      };
      const receipts = await readOptionalText(args, 'idempotency_key').fold(
        () => this.sendMessage.execute(request),
        (idempotencyKey) => this.sendMessage.execute({ ...request, idempotencyKey }),
      );
      return toolSuccess(typeof to === 'string' ? receipts[0] : { receipts });
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
