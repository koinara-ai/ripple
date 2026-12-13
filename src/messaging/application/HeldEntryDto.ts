import type { MessageSummaryDto } from './MessageSummaryDto';

// One fact wait tells a sender about a message it sent (ADR 0025): a Summary whose state is that
// fact, held or rejected, with the hook and the reason when the hook's tell_sender allows them.
export type HeldEntryDto = MessageSummaryDto & { hook?: string; reason?: string };
