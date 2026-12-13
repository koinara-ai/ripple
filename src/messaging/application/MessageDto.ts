import type { MessageSummaryDto } from './MessageSummaryDto';

// A message with its body, as read and wait return it (overview, Shapes): the envelope first, so a
// model reads who sent it and why before the body, and the trust mark, when set, just before it.
export type MessageDto = MessageSummaryDto & { trust?: string; body: string };
