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

export const takeBatch = (messages: Message[], room: number, sizeOf: MessageSize): Batch => {
  const taken = takeWithin(messages.slice(0, batchLimit), room, sizeOf).length;
  return { taken: messages.slice(0, taken), left: messages.slice(taken) };
};

// The first messages that fit in the room together, and always the first one, with no limit of
// count: how wait takes the holds it tells (ADR 0025). One pass, which stops at the first message
// that does not fit, so it never sizes the ones behind it.
export const takeWithin = (messages: Message[], room: number, sizeOf: MessageSize): Message[] => {
  const taken: Message[] = [];
  let left = room;
  for (const message of messages) {
    const size = sizeOf(message);
    if (size > left && taken.length > 0) {
      break;
    }
    taken.push(message);
    left -= size;
  }
  return taken;
};
