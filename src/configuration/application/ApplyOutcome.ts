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

// How an apply ended (ADR 0024): the plan was refused with all its problems, before any change; or
// the run stopped at a failure with the steps `applied` before it; or every step is done, with the
// drift the plan left.
export type ApplyOutcome =
  | { readonly kind: 'refused'; readonly problems: readonly Problem[] }
  | { readonly kind: 'stopped'; readonly applied: readonly Step[]; readonly failure: StepFailure }
  | {
      readonly kind: 'finished';
      readonly applied: readonly Step[];
      readonly drift: readonly string[];
    };
