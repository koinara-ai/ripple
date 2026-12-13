import { Maybe } from '@/shared/domain/Maybe';

export type RatePrimitives = { messages: number; seconds: number };

const isWholeNumberIn = (value: number, highest: number) =>
  Number.isInteger(value) && value >= 1 && value <= highest;

// A built-in hook with a rate matches only when the two agents of a message already have at
// least `messages` messages and refusal records between them, from the last `seconds` (ADR 0025).
// The store counts them; only the comparison is the domain's.
export class Rate {
  private constructor(
    private readonly messages: number,
    private readonly seconds: number,
  ) {}

  static parse({ messages, seconds }: RatePrimitives): Maybe<Rate> {
    return isWholeNumberIn(messages, 10_000) && isWholeNumberIn(seconds, 86_400)
      ? Maybe.some(new Rate(messages, seconds))
      : Maybe.none();
  }

  // The earliest time a message or a refusal record still counts at, itself included.
  countsSince(now: Date): Date {
    return new Date(now.getTime() - this.seconds * 1000);
  }

  isReachedBy(count: number): boolean {
    return count >= this.messages;
  }

  toPrimitives(): RatePrimitives {
    return { messages: this.messages, seconds: this.seconds };
  }
}
