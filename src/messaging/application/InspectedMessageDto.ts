import type { MessageDto } from './MessageDto';

// A message as the operator inspects it (overview, Operator API): the message an agent reads, and
// beside it the times its recipient read and acknowledged it and its idempotency key, when set.
export type InspectedMessageDto = {
  message: MessageDto;
  idempotency_key?: string;
  read_at?: string;
  acknowledged_at?: string;
};
