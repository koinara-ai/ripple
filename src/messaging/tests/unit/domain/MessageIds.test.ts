import { describe, expect, it } from 'bun:test';
import { MessageIds } from '../../../domain/value-objects/MessageIds';

const first = 'msg_3h8j2k5m7n9p1q4r6s8t';
const second = 'msg_7k2m9x4q8r1t5v3w6y0z';

describe('Message ids', () => {
  it('hold the ids given, in the order given', () => {
    const ids = MessageIds.create([second, first], 10);

    const listed = ids.list().map((id) => id.toPrimitives());

    expect(listed).toEqual([second, first]);
  });

  it.todo('refuse none, and more than their limit');
  it.todo('refuse an id named twice');
  it.todo('refuse a value not shaped like a message id');
});
