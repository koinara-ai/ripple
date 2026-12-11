import type { Message } from '../entities/Message';

// ADR 0008: read and wait return at most 10 messages at a time.
export const batchLimit = 10;

export type Batch = { taken: Message[]; left: Message[] };

export const takeBatch = (
  messages: Message[],
  _room: number,
  _sizeOf: (message: Message) => number,
): Batch => ({ taken: messages.slice(0, batchLimit), left: messages.slice(batchLimit) });
