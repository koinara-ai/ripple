import type { MessageSummaryDto } from './MessageSummaryDto';

// A message with its body, as read and wait return it (overview, Shapes): the envelope first, so a
// model reads who sent it and why before the body.
export type MessageDto = MessageSummaryDto & { body: string };
