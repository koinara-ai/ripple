import type { MessageDto } from './MessageDto';

// One page of the messages the daemon holds, between any agents, in commit order (ADR 0029).
export type MessageListDto = {
  messages: MessageDto[];
  next_cursor?: string;
};
