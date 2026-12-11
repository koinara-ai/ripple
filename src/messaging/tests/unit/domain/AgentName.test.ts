import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import { AgentName } from '../../../domain/value-objects/AgentName';

const refusalOf = (name: string): Record<string, unknown> => {
  try {
    AgentName.create(name);
    return { name, refusal: 'accepted' };
  } catch (error) {
    return error instanceof DomainError
      ? { name, refusal: error.code, ...error.details, message: error.message }
      : { name, refusal: 'unknown' };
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

    expect(refusals).toEqual(
      invalidNames.map((name) => ({
        name,
        refusal: 'invalid_argument',
        argument: 'name',
        message: `"${name}" is not a valid agent name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".`,
      })),
    );
  });

  it('refuses the reserved name ripple', () => {
    const name = 'ripple';

    const refusal = refusalOf(name);

    expect(refusal).toEqual({
      name,
      refusal: 'invalid_argument',
      argument: 'name',
      message: '"ripple" is a reserved name.',
    });
  });

  it('is equal to another agent name with the same text', () => {
    const name = AgentName.create('builder-1');

    const isEqual = name.equals(AgentName.create('builder-1'));

    expect(isEqual).toBe(true);
  });
});
