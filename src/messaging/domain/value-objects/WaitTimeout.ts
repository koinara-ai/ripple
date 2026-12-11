// How long a wait holds its call when there is no news (ADR 0008). 50 seconds by default fits
// Claude Code, which cuts a tool call at 60 seconds, with 10 to spare.
const defaultSeconds = 50;

export class WaitTimeout {
  private constructor(private readonly seconds: number) {}

  static create(seconds: number): WaitTimeout {
    return new WaitTimeout(seconds);
  }

  static byDefault(): WaitTimeout {
    return new WaitTimeout(defaultSeconds);
  }

  deadlineFrom(now: Date): Date {
    return new Date(now.getTime() + this.seconds * 1000);
  }
}
