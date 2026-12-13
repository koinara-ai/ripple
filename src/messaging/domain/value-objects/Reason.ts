import { Maybe } from '@/shared/domain/Maybe';

// The reason a hook gives for a refusal or a hold, read by the sender or the operator (ADR 0025):
// every control character and line break becomes a space, a lone surrogate becomes U+FFFD, and
// it is cut to 500 UTF-16 code units, never inside a surrogate pair. A reason with nothing else
// is no reason.
export class Reason {
  private constructor(readonly value: string) {}

  static parse(text: string): Maybe<Reason> {
    const limit = 500;
    const spaced = text.toWellFormed().replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
    const cut = spaced.slice(0, limit);
    const whole = cut.isWellFormed() ? cut : cut.slice(0, limit - 1);
    return whole.trim() === '' ? Maybe.none() : Maybe.some(new Reason(whole));
  }

  toPrimitives(): string {
    return this.value;
  }
}
