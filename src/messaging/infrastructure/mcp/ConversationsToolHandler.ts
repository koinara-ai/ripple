import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ConversationListDto } from '@/messaging/application/ConversationListDto';
import type { ConversationMessagesDto } from '@/messaging/application/ConversationMessagesDto';
import type { ListConversationMessagesUseCase } from '@/messaging/application/ListConversationMessagesUseCase';
import type { ListConversationsUseCase } from '@/messaging/application/ListConversationsUseCase';
import { messageIdFormat } from '@/messaging/domain/value-objects/MessageId';
import type { Maybe } from '@/shared/domain/Maybe';
import { conversationEntrySchema, messageSummarySchema } from './messageSchemas';
import { readOptionalText, refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `conversations` tool: the caller's conversations by latest activity or, given one, its
// messages without content. It changes nothing (ADR 0014). One tool for both, so a model never
// confuses two names one letter apart.
export class ConversationsToolHandler {
  static readonly definition = {
    title: 'Conversations',
    description:
      'Lists your conversations, latest activity first: up to 50, each with the other agent, its first and latest messages, how many it holds, how many of them are open for you, and whether one is a result. Given a conversation (the id of any message in it), lists its messages oldest first without their content: up to 100. next_cursor is there when more follow. Changes nothing.',
    inputSchema: toolSchema({
      type: 'object',
      properties: {
        conversation: {
          type: 'string',
          pattern: messageIdFormat.source,
          description: 'The id of any message in the conversation to list.',
        },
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
        conversations: { type: 'array', items: conversationEntrySchema },
        conversation: { type: 'string' },
        with: { type: 'string' },
        messages: { type: 'array', items: messageSummarySchema },
        next_cursor: { type: 'string' },
      },
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  };

  constructor(
    private readonly listConversations: ListConversationsUseCase,
    private readonly listConversationMessages: ListConversationMessagesUseCase,
  ) {}

  async handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, ['conversation', 'cursor']);
      const cursor = readOptionalText(args, 'cursor');
      const listed = await readOptionalText(args, 'conversation').fold<
        Promise<Record<string, unknown>>
      >(
        () => this.listAll(caller, cursor),
        (conversation) => this.listOne(caller, conversation, cursor),
      );
      return toolSuccess(listed);
    } catch (error) {
      return toolRefusal(error);
    }
  }

  private listAll(caller: string, cursor: Maybe<string>): Promise<ConversationListDto> {
    return cursor.fold(
      () => this.listConversations.execute(caller),
      (after) => this.listConversations.execute(caller, after),
    );
  }

  private listOne(
    caller: string,
    conversation: string,
    cursor: Maybe<string>,
  ): Promise<ConversationMessagesDto> {
    return cursor.fold(
      () => this.listConversationMessages.execute(caller, conversation),
      (after) => this.listConversationMessages.execute(caller, conversation, after),
    );
  }
}
