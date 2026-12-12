import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { AgentStep, Step } from '@/configuration/domain/value-objects/Step';

// Why an apply stopped at a step. `tokenLost`: the request to register or rotate the agent, or
// the write of its configuration after it, failed, so the daemon may have issued a token that is
// gone, and only a rotation gives the agent another. `tokenGone`: the configuration lost its token
// after the plan read it. `unreadable`: it can no longer be read, so it is never written.
// `interrupted`: the run was interrupted, for `reason`, before this step started.
export type StepFailure =
  | { readonly kind: 'failed'; readonly step: Step; readonly error: unknown }
  | { readonly kind: 'tokenLost'; readonly step: AgentStep; readonly error: unknown }
  | { readonly kind: 'tokenGone'; readonly step: AgentStep }
  | { readonly kind: 'unreadable'; readonly step: AgentStep; readonly reason: string }
  | { readonly kind: 'interrupted'; readonly step: Step; readonly reason: unknown };

// What an apply tells whoever runs it (ADR 0024): that it refused the plan and why, or each step
// once it is done, then either the step it stopped at or the drift it left.
export interface ApplyProgress {
  refused(problems: readonly Problem[]): void;
  applied(step: Step): void;
  stopped(failure: StepFailure): void;
  finished(drift: readonly string[]): void;
}
