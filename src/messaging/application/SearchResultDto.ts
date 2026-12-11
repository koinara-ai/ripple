import type { MessageSummaryDto } from './MessageSummaryDto';

// One page of the messages a search matches, newest first, without content (ADR 0027).
export type SearchResultDto = {
  messages: MessageSummaryDto[];
  next_cursor?: string;
};
