import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';

// What happens to the drift, the active agents the file does not declare: --prune removes it.
export type DriftHandling = 'reported' | 'removed';

// What one run of `ripple apply` asks for: the agents and skill folders the configuration file
// declares, with paths already resolved, and the run's own options (ADR 0024).
export type ConfigurationRequest = {
  readonly agents: readonly DeclaredAgent[];
  readonly skillFolders: readonly string[];
  readonly rotations: readonly string[];
  readonly drift: DriftHandling;
};
