import type { CallToolResult } from '@modelcontextprotocol/server';
import type { WithdrawQuestionUseCase } from '@/messaging/application/WithdrawQuestionUseCase';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import { messageSummarySchema } from './messageSchemas';
import type { ToolCall } from './ToolCall';
import { readText, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `withdraw` tool: the asker abandons its pending question, and an answer to it is refused
// from then on. Withdrawing again changes nothing (ADRs 0006 and 0014).
export class WithdrawToolHandler {
  static readonly definition = {
    title: 'Withdraw',
    description:
      'Withdraws a pending question you asked, when you no longer need its answer: the question becomes abandoned, and an answer to it is refused. A question already answered cannot be withdrawn. Withdrawing again changes nothing.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        question: {
          type: 'string',
          pattern: messageIdFormat.source,
          description: 'The id of the question you asked.',
        },
      },
      required: ['question'],
      additionalProperties: false,
    }),
    outputSchema: toolSchema({
      type: 'object',
      properties: { question: messageSummarySchema },
      required: ['question'],
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  };

  constructor(private readonly withdrawQuestion: WithdrawQuestionUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['question']);
      const question = await this.withdrawQuestion.execute(
        caller,
        call.token,
        readText(args, 'question'),
      );
      return toolSuccess({ question });
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
