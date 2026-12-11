import type { MessageSummaryDto } from './MessageSummaryDto';

// The pending questions an agent owes and those it asked, each oldest first (overview, Tools).
// `owed_more` and `asked_more` count those left out, when there are any.
export type QuestionsDto = {
  owed: MessageSummaryDto[];
  asked: MessageSummaryDto[];
  owed_more?: number;
  asked_more?: number;
};
