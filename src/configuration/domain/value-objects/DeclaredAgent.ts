import type { Harness } from '@/configuration/domain/value-objects/Harness';

// An agent as the configuration file declares it, with its harness configuration's path resolved
// (ADR 0024).
export type DeclaredAgent = {
  readonly name: string;
  readonly harness: Harness;
  readonly harnessConfiguration: string;
};
