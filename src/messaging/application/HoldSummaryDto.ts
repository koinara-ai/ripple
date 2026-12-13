import type { MessageSummaryDto } from './MessageSummaryDto';

// A held message as the operator lists it (overview, Operator API): its Summary, with the hook that
// held it and its reason, which the operator always sees (ADR 0025).
export type HoldSummaryDto = MessageSummaryDto & { hook: string; reason: string };
