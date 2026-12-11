import type { QuestionState, RecipientState } from '../domain/entities/Message';
import type { KindName } from '../domain/value-objects/Kind';

// A message without its body, in the wire's names and order (overview, Shapes): listings never
// show content (ADR 0004).
export type MessageSummaryDto = {
  id: string;
  kind: KindName;
  from: string;
  to: string;
  conversation: string;
  reply_to?: string;
  sent_at: string;
  state: RecipientState;
  question?: QuestionState;
};
