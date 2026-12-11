// One page of an agent's conversations, latest activity first (overview, Shapes).
export type MessageOutlineDto = {
  id: string;
  from: string;
  kind: string;
  sent_at: string;
};

export type ConversationEntryDto = {
  conversation: string;
  with: string;
  first: MessageOutlineDto;
  latest: MessageOutlineDto;
  count: number;
  open: number;
  has_result: boolean;
};

export type ConversationListDto = {
  conversations: ConversationEntryDto[];
  next_cursor?: string;
};
