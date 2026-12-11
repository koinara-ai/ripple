import type { MessageOutlineDto } from './MessageOutlineDto';

// A conversation as the conversations listing shows it to one of its two agents (overview, Shapes).
export type ConversationEntryDto = {
  conversation: string;
  with: string;
  first: MessageOutlineDto;
  latest: MessageOutlineDto;
  count: number;
  open: number;
  has_result: boolean;
};
