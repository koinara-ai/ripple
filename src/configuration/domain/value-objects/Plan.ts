import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { Step } from '@/configuration/domain/value-objects/Step';

// The steps an apply would run, in order, the active agents the file does not declare, and the
// problems that refuse it.
export type Plan = {
  readonly steps: readonly Step[];
  readonly drift: readonly string[];
  readonly problems: readonly Problem[];
};
