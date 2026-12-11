import type { Clock } from '../../../shared/application/ports/Clock';

// A stub of the clock: always the same instant, so tests can state the times they expect.
export class FixedClock implements Clock {
  constructor(private readonly instant: Date) {}

  now(): Date {
    return this.instant;
  }
}
