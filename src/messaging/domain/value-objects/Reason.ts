import { Maybe } from '@/shared/domain/Maybe';

// The reason a hook gives for a refusal or a hold, read by the sender or the operator (ADR 0025):
// every control character, line break and format character becomes a space, a lone surrogate
// becomes U+FFFD, and it is cut to 500 UTF-16 code units, never inside a surrogate pair. A reason
// with nothing else is no reason.
export class Reason {
  private constructor(readonly value: string) {}

  static parse(text: string): Maybe<Reason> {
    const whole = Reason.cleaned(text, 500);
    return whole.trim() === '' ? Maybe.none() : Maybe.some(new Reason(whole));
  }

  // Any text a hook controls, made safe for a reader and a log line: no character can break a
  // line, move the cursor or reorder what follows it (ADR 0025).
  static cleaned(text: string, limit: number): string {
    const spaced = text.toWellFormed().replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ');
    const cut = spaced.slice(0, limit);
    return cut.isWellFormed() ? cut : cut.slice(0, limit - 1);
  }

  toPrimitives(): string {
    return this.value;
  }
}
