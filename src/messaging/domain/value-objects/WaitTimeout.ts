import { DomainError } from '../../../shared/domain/DomainError';

// How long a wait holds its call when there is no news (ADR 0008). 50 seconds by default fits
// Claude Code, which cuts a tool call at 60 seconds, with 10 to spare. 0 checks without waiting,
// and 600 matches the longest default limit of a harness and bounds how long a wait outlives a
// client that vanished.
export const defaultWaitSeconds = 50;
export const longestWaitSeconds = 600;

export class WaitTimeout {
  private constructor(private readonly seconds: number) {}

  static create(seconds: number): WaitTimeout {
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > longestWaitSeconds) {
      throw DomainError.createValidation(
        'invalid_argument',
        `timeout_seconds must be an integer from 0 to ${longestWaitSeconds}.`,
        { argument: 'timeout_seconds' },
      );
    }
    return new WaitTimeout(seconds);
  }

  static byDefault(): WaitTimeout {
    return new WaitTimeout(defaultWaitSeconds);
  }

  deadlineFrom(now: Date): Date {
    return new Date(now.getTime() + this.seconds * 1000);
  }
}
