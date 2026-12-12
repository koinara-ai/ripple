// How much news an agent has, which a notifier counts before its pointer goes out (ADR 0009): its
// unread messages, and separately the other news, the abandonments it was not told yet (ADR 0025).
// Never a sum: a question abandoned before it was read is in both.
export type NewsCountDto = {
  unread: number;
  other: number;
};
