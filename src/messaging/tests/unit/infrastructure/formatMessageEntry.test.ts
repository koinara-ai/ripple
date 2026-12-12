import { describe, expect, it } from 'bun:test';
import { formatMessageEntry } from '@/messaging/infrastructure/cli/formatMessageEntry';
import { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';

const messageWith = (body: string) =>
  new DaemonAnswer(
    {
      id: 'msg_7k2m9x4q8r1t5v3w6y0z',
      kind: 'question',
      from: 'builder-1',
      to: 'coordinator',
      conversation: 'msg_3h8j2k5m7n9p1q4r6s8t',
      reply_to: 'msg_3h8j2k5m7n9p1q4r6s8t',
      sent_at: '2026-12-11T09:30:12.345Z',
      state: 'read',
      body,
    },
    { baseUrl: 'http://127.0.0.1:7475', status: 200 },
  );

describe('A message entry for the terminal', () => {
  it('heads the entry with when, which, what kind, who to whom and the conversation, two spaces apart', () => {
    const entry = formatMessageEntry(messageWith('Which parser?'));

    expect(entry.split('\n')[0]).toBe(
      '2026-12-11T09:30:12.345Z  msg_7k2m9x4q8r1t5v3w6y0z  question  builder-1 -> coordinator  conversation msg_3h8j2k5m7n9p1q4r6s8t',
    );
  });

  it('indents each body line by four spaces and ends the entry with a blank line', () => {
    const entry = formatMessageEntry(messageWith('Which parser?\n\tThe fast one?'));

    expect(entry.split('\n').slice(1)).toEqual([
      '    Which parser?',
      '    \tThe fast one?',
      '',
      '',
    ]);
  });

  it('leaves an empty body line empty, with no trailing spaces', () => {
    const entry = formatMessageEntry(messageWith('First.\n\nThird.'));

    expect(entry.split('\n').slice(1)).toEqual(['    First.', '', '    Third.', '', '']);
  });
});
