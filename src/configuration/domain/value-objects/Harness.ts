// The harnesses Ripple writes a configuration for. Each one names one format that never changes
// (ADR 0024); the schema's `harness` values are these, which a test keeps in step.
export const harnesses = ['claude-code', 'opencode', 'omp'] as const;

export type Harness = (typeof harnesses)[number];
