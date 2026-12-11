import type { ApplyProgress, StepFailure } from '@/configuration/application/ports/ApplyProgress';
import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { Step } from '@/configuration/domain/value-objects/Step';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';

// How an apply ended, as its progress told it.
export type Ending =
  | { kind: 'refused'; problems: readonly Problem[] }
  | { kind: 'stopped'; failure: StepFailure }
  | { kind: 'finished'; drift: readonly string[] };

// What one apply told its progress, which ApplyCommandHandler passes and words once the run
// ends: the steps it did and how it ended.
export class ApplyRecord implements ApplyProgress {
  private steps: readonly Step[] = [];
  private end: Maybe<Ending> = Maybe.none();

  refused(problems: readonly Problem[]): void {
    this.end = Maybe.some({ kind: 'refused', problems });
  }

  applied(step: Step): void {
    this.steps = [...this.steps, step];
  }

  stopped(failure: StepFailure): void {
    this.end = Maybe.some({ kind: 'stopped', failure });
  }

  finished(drift: readonly string[]): void {
    this.end = Maybe.some({ kind: 'finished', drift });
  }

  stepsDone(): readonly Step[] {
    return this.steps;
  }

  // The use case always ends with one of the three; an apply that did not is a defect, reported
  // as a failure of the command rather than a stack trace.
  ending(): Ending {
    return this.end.fold(
      () => {
        throw new CommandFailure('ripple apply ended without saying how it ended.', 1);
      },
      (ending) => ending,
    );
  }
}
