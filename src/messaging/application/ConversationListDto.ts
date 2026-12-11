import type { ConversationEntryDto } from './ConversationEntryDto';

// One page of an agent's conversations, latest activity first (overview, Tools).
export type ConversationListDto = {
  conversations: ConversationEntryDto[];
  next_cursor?: string;
};
