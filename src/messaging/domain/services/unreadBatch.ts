import type { Message } from '../entities/Message';

// ADR 0008: read and wait return at most 10 messages at a time.
export const batchLimit = 10;

export type MessageSize = (message: Message) => number;

export type Batch = { taken: Message[]; left: Message[] };

const sizeOfAll = (messages: Message[], sizeOf: MessageSize): number =>
  messages.reduce((size, message) => size + sizeOf(message), 0);

export const takeBatch = (messages: Message[], room: number, sizeOf: MessageSize): Batch => {
  const candidates = messages.slice(0, batchLimit);
  const fitting = candidates.filter(
    (_, position) => sizeOfAll(candidates.slice(0, position + 1), sizeOf) <= room,
  ).length;
  return { taken: messages.slice(0, fitting), left: messages.slice(fitting) };
};
