import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ListQuestionsUseCase } from '@/messaging/application/ListQuestionsUseCase';
import { messageSummarySchema } from './messageSchemas';
import { refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `questions` tool: the pending questions the caller owes and those it asked. It changes
// nothing (ADRs 0006 and 0014).
export class QuestionsToolHandler {
  static readonly definition = {
    title: 'Questions',
    description:
      'Lists the pending questions you owe an answer to and those you asked, each oldest first, up to 50 of each, without their content. owed_more and asked_more count the rest. Answer a question with reply and kind answer. Changes nothing.',
    inputSchema: toolSchema({ type: 'object', properties: {}, additionalProperties: false }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        owed: { type: 'array', items: messageSummarySchema },
        asked: { type: 'array', items: messageSummarySchema },
        owed_more: { type: 'integer' },
        asked_more: { type: 'integer' },
      },
      required: ['owed', 'asked'],
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  };

  constructor(private readonly listQuestions: ListQuestionsUseCase) {}

  async handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, []);
      return toolSuccess(await this.listQuestions.execute(caller));
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
