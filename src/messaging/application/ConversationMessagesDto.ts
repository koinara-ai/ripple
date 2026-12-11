import type { MessageSummaryDto } from './MessageSummaryDto';

// One page of a conversation's messages, oldest first, without content (overview, Tools).
export type ConversationMessagesDto = {
  conversation: string;
  with: string;
  messages: MessageSummaryDto[];
  next_cursor?: string;
};
