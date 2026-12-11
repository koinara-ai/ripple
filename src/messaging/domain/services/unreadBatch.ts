import type { Message } from '../entities/Message';

export type Batch = { taken: Message[]; left: Message[] };

export const takeBatch = (
  messages: Message[],
  _room: number,
  _sizeOf: (message: Message) => number,
): Batch => ({ taken: messages, left: [] });
