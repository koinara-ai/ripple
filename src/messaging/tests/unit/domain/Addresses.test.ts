import { describe, expect, it } from 'bun:test';
import { Addresses, recipientLimit } from '@/messaging/domain/value-objects/Addresses';
import { DomainError } from '@/shared/domain/DomainError';

const refusalOf = (create: () => unknown): Record<string, unknown> | string => {
  try {
    create();
    return 'accepted';
  } catch (error) {
    return error instanceof DomainError
      ? { code: error.code, message: error.message, ...error.details }
      : 'unknown';
  }
};

const builders = (count: number) =>
  Array.from({ length: count }, (_, position) => `builder-${position + 1}`);

describe('The addresses of a send', () => {
  it('hold the names given, in the order given', () => {
    const addresses = Addresses.create(['builder-2', 'builder-1']);

    const listed = addresses.list();

    expect(listed).toEqual(['builder-2', 'builder-1']);
  });

  it('hold one name, and as many as the recipient limit', () => {
    const lists = [['builder-1'], builders(recipientLimit)];

    const refusals = lists.map((values) => refusalOf(() => Addresses.create(values)));

    expect(recipientLimit).toBe(20);
    expect(refusals).toEqual(['accepted', 'accepted']);
  });

  it('refuse none, and more than the recipient limit', () => {
    const lists = [[], builders(recipientLimit + 1)];

    const refusals = lists.map((values) => refusalOf(() => Addresses.create(values)));

    const refusal = {
      code: 'invalid_argument',
      message: 'to must name 1 to 20 agents.',
      argument: 'to',
    };
    expect(refusals).toEqual([refusal, refusal]);
  });

  it('refuse a name listed twice, naming it', () => {
    const values = ['builder-1', 'builder-2', 'builder-1'];

    const refusal = refusalOf(() => Addresses.create(values));

    expect(refusal).toEqual({
      code: 'invalid_argument',
      message: 'to names builder-1 more than once: name each agent once.',
      argument: 'to',
    });
  });
});
