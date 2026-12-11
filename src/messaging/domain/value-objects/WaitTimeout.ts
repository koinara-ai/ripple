// How long a wait holds its call when there is no news (ADR 0008).
export class WaitTimeout {
  private constructor(private readonly seconds: number) {}

  static create(seconds: number): WaitTimeout {
    return new WaitTimeout(seconds);
  }

  deadlineFrom(now: Date): Date {
    return new Date(now.getTime() + this.seconds * 1000);
  }
}
