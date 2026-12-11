import type { CallToolResult } from '@modelcontextprotocol/server';
import type { SendMessageUseCase } from '../../application/SendMessageUseCase';
import { receiptSchema } from './messageSchemas';
import { readOptionalText, readText, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `send` tool: starts a conversation with a note, a question or a result (ADR 0014). The
// sender is the agent whose token signed the request, never an argument (ADR 0002).
export class SendToolHandler {
  static readonly definition = {
    title: 'Send',
    description:
      'Starts a conversation: sends a note, a question or a result to one agent. The receipt means the message is stored, not that the agent read it. To answer or reply to a message you received, use reply.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        to: { type: 'string', description: 'The agent name of the recipient. agents lists them.' },
        kind: {
          type: 'string',
          enum: ['note', 'question', 'result'],
          description:
            'note informs or hands over work, question owes you one answer, result reports the outcome of work with its evidence.',
        },
        body: {
          type: 'string',
          minLength: 1,
          maxLength: 20000,
          description: 'Plain text, at most 20000 characters. Line breaks are line feeds.',
        },
        idempotency_key: {
          type: 'string',
          pattern: '^[A-Za-z0-9._:-]{1,128}$',
          description:
            'Your label for this message. Sending again with the same key stores nothing new.',
        },
      },
      required: ['to', 'kind', 'body'],
      additionalProperties: false,
    }),
    outputSchema: toolSchema(receiptSchema),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  };

  constructor(private readonly sendMessage: SendMessageUseCase) {}

  async handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['to', 'kind', 'body', 'idempotency_key']);
      const request = {
        sender: caller,
        to: readText(args, 'to'),
        kind: readText(args, 'kind'),
        body: readText(args, 'body'),
      };
      const receipt = await readOptionalText(args, 'idempotency_key').fold(
        () => this.sendMessage.execute(request),
        (idempotencyKey) => this.sendMessage.execute({ ...request, idempotencyKey }),
      );
      return toolSuccess(receipt);
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
