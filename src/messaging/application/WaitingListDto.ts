import type { MessageSummaryDto } from './MessageSummaryDto';

// A message that waits on someone, as the operator lists it (overview, Operator API): a held one waits
// for `release`, with the hook and reason the operator always sees (ADR 0025), and a pending
// question for its `answer` (ADR 0006).
export type WaitingSummaryDto = MessageSummaryDto & {
  waits_for: 'release' | 'answer';
  hook?: string;
  reason?: string;
};

// One page of what waits, oldest first.
export type WaitingListDto = { messages: WaitingSummaryDto[]; next_cursor?: string };
