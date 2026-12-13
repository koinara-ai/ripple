import type { MessageDto } from './MessageDto';

// A message as the operator inspects it (overview, Operator API): the message its recipient reads,
// and beside it the hook and reason of its latest hold and the sender's copy of a body a deliver
// hook rewrote (ADR 0025), its idempotency key, and the times its recipient read and acknowledged
// it, when set.
export type InspectedMessageDto = {
  message: MessageDto;
  hook?: string;
  reason?: string;
  sender_body?: string;
  idempotency_key?: string;
  read_at?: string;
  acknowledged_at?: string;
};
