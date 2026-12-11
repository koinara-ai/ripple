// What a sender gets once its message is stored, in the wire's names (overview, Shapes). It means
// stored, never read. `replay` is true when an idempotency key matched an earlier send (ADR 0005).
export type ReceiptDto = {
  id: string;
  conversation: string;
  to: string;
  sent_at: string;
  replay: boolean;
};
