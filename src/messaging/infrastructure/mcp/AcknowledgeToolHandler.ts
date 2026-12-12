import type { CallToolResult } from '@modelcontextprotocol/server';
import {
  type AcknowledgeMessagesUseCase,
  acknowledgementLimit,
} from '@/messaging/application/AcknowledgeMessagesUseCase';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import type { ToolCall } from './ToolCall';
import { readTextList, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `acknowledge` tool: the caller says it has handled messages it received, which then leave
// its inbox. All or nothing, and acknowledging again changes nothing (ADRs 0004 and 0014).
export class AcknowledgeToolHandler {
  static readonly definition = {
    title: 'Acknowledge',
    description:
      'Marks messages you received as handled, so they leave your inbox. Acknowledge a message once you have acted on it; reply acknowledges the message it replies to. If one id is not a message you received, nothing is acknowledged. Acknowledging again changes nothing.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string', pattern: messageIdFormat.source },
          minItems: 1,
          maxItems: acknowledgementLimit,
          uniqueItems: true,
          description: 'The ids of the messages you handled.',
        },
      },
      required: ['ids'],
      additionalProperties: false,
    }),
    outputSchema: toolSchema({
      type: 'object',
      properties: { acknowledged: { type: 'array', items: { type: 'string' } } },
      required: ['acknowledged'],
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  };

  constructor(private readonly acknowledgeMessages: AcknowledgeMessagesUseCase) {}

  async handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['ids']);
      const ids = readTextList(args, 'ids');
      await this.acknowledgeMessages.execute(caller, call.token, ids);
      return toolSuccess({ acknowledged: ids });
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
