// A message without its body, in the wire's names and order (overview, Shapes): listings never
// show content (ADR 0004). Values are plain strings, as clients read them (ADR 0017).
export type QuestionStateDto = {
  state: string;
  answer?: string;
  cause?: string;
  removed?: string;
};

export type MessageSummaryDto = {
  id: string;
  kind: string;
  from: string;
  to: string;
  conversation: string;
  reply_to?: string;
  sent_at: string;
  state: string;
  question?: QuestionStateDto;
};
