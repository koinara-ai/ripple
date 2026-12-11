import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import { MessageIds } from '../../../domain/value-objects/MessageIds';

const first = 'msg_3h8j2k5m7n9p1q4r6s8t';
const second = 'msg_7k2m9x4q8r1t5v3w6y0z';
const third = 'msg_0000000000000000000a';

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

describe('Message ids', () => {
  it('hold the ids given, in the order given', () => {
    const ids = MessageIds.create([second, first], 10);

    const listed = ids.list().map((id) => id.toPrimitives());

    expect(listed).toEqual([second, first]);
  });

  it('refuse none, and more than their limit', () => {
    const lists = [[], [first, second, third]];

    const refusals = lists.map((values) => refusalOf(() => MessageIds.create(values, 2)));

    expect(refusals).toEqual([
      { code: 'invalid_argument', message: 'ids must hold 1 to 2 message ids.', argument: 'ids' },
      { code: 'invalid_argument', message: 'ids must hold 1 to 2 message ids.', argument: 'ids' },
    ]);
  });

  it('refuse an id named twice', () => {
    const values = [first, second, first];

    const refusal = refusalOf(() => MessageIds.create(values, 10));

    expect(refusal).toEqual({
      code: 'invalid_argument',
      message: `ids names ${first} more than once: name each message once.`,
      argument: 'ids',
    });
  });

  it('refuse a value not shaped like a message id, quoting it', () => {
    const values = [first, 'msg_1'];

    const refusal = refusalOf(() => MessageIds.create(values, 10));

    expect(refusal).toEqual({
      code: 'invalid_argument',
      message:
        'ids holds "msg_1", which is not a message id: msg_ and 20 characters of 0-9 and a-z, without i, l, o and u.',
      argument: 'ids',
    });
  });
});
