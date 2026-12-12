import { describe, expect, it } from 'bun:test';
import schema from '@/configuration/infrastructure/file/ripple.schema.json' with { type: 'json' };
import { wakes } from '@/shared/infrastructure/daemon/daemonSettings';

// ripple serve wires one wake path per value of `wakes`, so the schema allowing exactly these
// values, alone or in a list, means every wake the file accepts is one serve can wire.
describe('The wake paths of the configuration file', () => {
  it('allows every wake path serve can wire, and no other', () => {
    const [one, list] = schema.properties.daemon.properties.wake.anyOf;

    expect([one?.enum, list?.items?.enum]).toEqual([[...wakes], [...wakes]]);
  });
});
