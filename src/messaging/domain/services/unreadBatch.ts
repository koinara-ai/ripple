import type { Message } from '@/messaging/domain/entities/Message';

// The batch that read and wait return (ADR 0008): at most 10 messages, in the order given, stopping
// before the one that would make the result overflow its room, but always at least one, so a
// large message never blocks the ones behind it. The caller says how much room a message takes,
// because that depends on how its result is written.

export const batchLimit = 10;

// Claude Code saves a longer tool result to a file instead of showing it to the model (ADR 0008).
export const resultLimit = 50_000;

export type MessageSize = (message: Message) => number;

export type Batch = { taken: Message[]; left: Message[] };

const sizeOfAll = (messages: Message[], sizeOf: MessageSize): number =>
  messages.reduce((size, message) => size + sizeOf(message), 0);

export const takeBatch = (messages: Message[], room: number, sizeOf: MessageSize): Batch => {
  const candidates = messages.slice(0, batchLimit);
  const fitting = candidates.filter(
    (_, position) => sizeOfAll(candidates.slice(0, position + 1), sizeOf) <= room,
  ).length;
  const taken = Math.max(fitting, 1);
  return { taken: messages.slice(0, taken), left: messages.slice(taken) };
};
