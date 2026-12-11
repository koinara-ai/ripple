import type { MessageSummaryDto } from './MessageSummaryDto';

// One page of an agent's open messages, oldest first, and how many it has open in all.
export type InboxDto = {
  messages: MessageSummaryDto[];
  open: number;
  next_cursor?: string;
};
