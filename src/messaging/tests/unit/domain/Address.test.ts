import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import { Address } from '../../../domain/value-objects/Address';

describe('Address', () => {
  it('names the agent whose name it is, and no agent when it is not a valid name', () => {
    const texts = ['builder-1', 'Builder-1'];

    const named = texts.map((text) =>
      Address.create(text)
        .agentName()
        .fold(
          () => 'nobody',
          (name) => name.toPrimitives(),
        ),
    );

    expect(named).toEqual(['builder-1', 'nobody']);
  });

  it('refuses any address with @, kept for later address forms', () => {
    const texts = ['builder-1@laptop', '@builders'];

    const refusals = texts.map((text) => {
      try {
        Address.create(text);
        return 'accepted';
      } catch (error) {
        return error instanceof DomainError ? { code: error.code, message: error.message } : 'x';
      }
    });

    expect(refusals).toEqual(
      texts.map(() => ({
        code: 'address_unsupported',
        message:
          'Ripple does not support addresses with "@" yet. Send to an agent name: agents lists them.',
      })),
    );
  });
});
