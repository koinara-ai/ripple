import type { MessageSummaryDto } from './MessageSummaryDto';

// A message that waits on someone, as the operator lists it (overview, Operator API): `held`, with
// the hook and reason the operator always sees (ADR 0025), or a pending `question` (ADR 0006).
export type WaitingSummaryDto = MessageSummaryDto & {
  waiting: 'held' | 'question';
  hook?: string;
  reason?: string;
};

// One page of what waits, oldest first.
export type WaitingListDto = { messages: WaitingSummaryDto[]; next_cursor?: string };
