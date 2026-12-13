import type { HeldEntryDto } from './HeldEntryDto';
import type { MessageDto } from './MessageDto';
import type { MessageSummaryDto } from './MessageSummaryDto';

// What wait returns (overview, Tools): the batch of unread messages, now read, the questions whose
// abandonment the waiter is told now, the holds and rejections of messages it sent that it is told
// now (ADR 0025), and how many unread messages are left beyond the batch.
export type NewsDto = {
  messages: MessageDto[];
  abandoned: MessageSummaryDto[];
  held: HeldEntryDto[];
  unread_left: number;
};
