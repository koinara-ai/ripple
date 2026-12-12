// How much news an agent has when a pointer goes out (ADR 0025): its unread messages, and
// separately the other news. Structurally what messaging's count of news returns.
export type NewsCount = { unread: number; other: number };
