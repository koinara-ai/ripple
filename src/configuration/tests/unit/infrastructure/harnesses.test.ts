import { describe, expect, it } from 'bun:test';
import { harnesses } from '@/configuration/domain/value-objects/Harness';
import schema from '@/configuration/infrastructure/file/ripple.schema.json' with { type: 'json' };

// FileHarnessConfigurations keeps one format per Harness, which its type checks, so the schema
// allowing exactly these harnesses means every allowed harness has a format.
describe('The harnesses of the configuration file', () => {
  it('has a harness format for every harness the schema allows, and no other', () => {
    const allowed = schema.properties.agent.items.properties.harness.enum;

    const withFormat = [...harnesses];

    expect(allowed).toEqual(withFormat);
  });
});
