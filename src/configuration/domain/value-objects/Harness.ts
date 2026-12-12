// The harnesses Ripple writes a configuration for. Each one names one format that never changes
// (ADR 0024); the schema's `harness` values are these, which a test keeps in step.
// `plugin` is a Claude Code or OMP session that runs the Ripple plugin (ADR 0030): its file holds
// the token alone, for the session's RIPPLE_TOKEN, and apply writes no `ripple` entry for it.
export const harnesses = ['claude-code', 'opencode', 'omp', 'plugin'] as const;

export type Harness = (typeof harnesses)[number];
