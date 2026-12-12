import type { Harness } from '@/configuration/domain/value-objects/Harness';

// What one wake kind adds to a harness's `ripple` entry (ADR 0022, ADR 0028): headers the harness
// fills from an environment variable of the session, named by the variable so that each harness's
// own syntax writes it, and other keys of the entry. The additions of several kinds merge, each
// kind keeping its own headers.
export type WakeAdditions = {
  headersFromEnvironment: Readonly<Record<string, string>>;
  keys: Readonly<Record<string, string>>;
};

// The wake kinds the daemon binds, as the harness configurations must carry them.
export interface WakeEntries {
  additionsFor(harness: Harness): WakeAdditions;
}
