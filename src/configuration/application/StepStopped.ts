import type { StepFailure } from '@/configuration/application/ports/ApplyProgress';

// How a step that fails stops an apply: thrown where the failure is known, caught in one place,
// and reported through ApplyProgress.stopped. Its message is never shown.
export class StepStopped extends Error {
  constructor(readonly failure: StepFailure) {
    super(`step ${failure.step.kind} stopped`);
  }
}
