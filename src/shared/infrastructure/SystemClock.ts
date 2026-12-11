import type { Clock } from '@/shared/application/ports/Clock';

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
