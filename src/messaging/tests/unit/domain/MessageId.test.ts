import { describe, expect, it } from 'bun:test';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { DomainError } from '@/shared/domain/DomainError';
import { invalidArgumentForm } from './invalidArgumentForm';

describe('MessageId', () => {
  it('is generated as msg_ followed by 20 lowercase Crockford base32 characters', () => {
    const id = MessageId.generate();

    const text = id.toPrimitives();

    expect(text).toMatch(/^msg_[0-9a-hjkmnp-tv-z]{20}$/);
  });

  it('is never generated twice', () => {
    const count = 1000;

    const ids = new Set(Array.from({ length: count }, () => MessageId.generate().toPrimitives()));

    expect(ids.size).toBe(count);
  });

  it('accepts a well-formed id exactly as given', () => {
    const text = 'msg_7k2m9x4q8r1t5v3w6y0z';

    const id = MessageId.create(text, 'cursor');

    expect(id.toPrimitives()).toBe(text);
  });

  it('refuses any other shape as an invalid argument, naming the argument', () => {
    const malformed = [
      'MSG_7K2M9X4Q8R1T5V3W6Y0Z',
      'msg_7k2m9x4q8r1t5v3w6y0',
      'msg_7k2m9x4q8r1t5v3w6y0zz',
      'msg_7k2m9x4q8r1t5v3w6y0i',
      '7k2m9x4q8r1t5v3w6y0zabcd',
      'builder-1',
      'xmsg_7k2m9x4q8r1t5v3w6y0z',
    ];

    const refusals = malformed.map((text) => {
      try {
        MessageId.create(text, 'cursor');
        return 'accepted';
      } catch (error) {
        return error instanceof DomainError
          ? { code: error.code, ...error.details, message: error.message }
          : 'unknown';
      }
    });

    expect(refusals).toEqual(
      malformed.map(() => ({
        code: 'invalid_argument',
        argument: 'cursor',
        message: invalidArgumentForm('cursor'),
      })),
    );
  });
});
