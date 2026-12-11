import { describe, expect, it } from 'bun:test';
import { AgentName } from '../../../domain/value-objects/AgentName';

const refusalOf = (name: string) => {
  try {
    AgentName.create(name);
    return 'accepted';
  } catch (error) {
    return error instanceof Error ? error.message : 'unknown';
  }
};

describe('AgentName', () => {
  it('accepts lowercase letters, digits and hyphens that start with a letter', () => {
    const names = ['builder', 'builder-1', 'a', 'coordinator-2b', 'a'.repeat(32)];

    const created = names.map((name) => AgentName.create(name).toPrimitives());

    expect(created).toEqual(names);
  });

  it('refuses a name that breaks the agent name format', () => {
    const invalidNames = [
      '',
      'Builder-1',
      '1builder',
      '-builder',
      'builder-',
      'build er',
      'a'.repeat(33),
    ];

    const refusals = invalidNames.map(refusalOf);

    expect(refusals.every((refusal) => refusal.includes('is not a valid agent name'))).toBe(true);
  });

  it('refuses the reserved name ripple', () => {
    const name = 'ripple';

    const refusal = refusalOf(name);

    expect(refusal).toContain('reserved');
  });

  it('is equal to another agent name with the same text', () => {
    const name = AgentName.create('builder-1');

    const isEqual = name.equals(AgentName.create('builder-1'));

    expect(isEqual).toBe(true);
  });
});
