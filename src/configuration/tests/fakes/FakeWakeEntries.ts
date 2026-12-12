import type { WakeAdditions, WakeEntries } from '@/configuration/application/ports/WakeEntries';
import type { Harness } from '@/configuration/domain/value-objects/Harness';

// A wake kind as the harness configurations see it: the additions it gives for each harness.
export class FakeWakeEntries implements WakeEntries {
  constructor(private readonly additions: (harness: Harness) => Partial<WakeAdditions>) {}

  additionsFor(harness: Harness): WakeAdditions {
    return { headersFromEnvironment: {}, keys: {}, ...this.additions(harness) };
  }
}
