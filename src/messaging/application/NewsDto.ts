import type { MessageDto } from './MessageDto';
import type { MessageSummaryDto } from './MessageSummaryDto';

// What wait returns (overview, Tools): the batch of unread messages, now read, the questions whose
// abandonment the waiter is told now, and how many unread messages are left beyond the batch.
export type NewsDto = {
  messages: MessageDto[];
  abandoned: MessageSummaryDto[];
  unread_left: number;
};
