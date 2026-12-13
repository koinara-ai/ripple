import type { HoldSummaryDto } from './HoldSummaryDto';

// One page of the held messages, oldest first (overview, Operator API).
export type HoldListDto = { messages: HoldSummaryDto[]; next_cursor?: string };
