import { describe, expect, it } from 'bun:test';
import { messageSchema } from '@/messaging/infrastructure/mcp/messageSchemas';

describe('The message schema of read and wait', () => {
  it('adds a string trust mark and then the string body to the summary', () => {
    const { properties = {} } = messageSchema;

    expect(Object.entries(properties).slice(-2)).toEqual([
      ['trust', { type: 'string' }],
      ['body', { type: 'string' }],
    ]);
  });
});
