import type { MessageDto } from './MessageDto';

// One page of a conversation as the operator inspects it: its messages with their bodies, oldest
// first (ADR 0029).
export type InspectedConversationDto = {
  conversation: string;
  messages: MessageDto[];
  next_cursor?: string;
};
