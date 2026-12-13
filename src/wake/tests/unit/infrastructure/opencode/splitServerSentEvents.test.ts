import { describe, expect, it } from 'bun:test';
import { splitServerSentEvents } from '@/wake/infrastructure/adapters/opencode/splitServerSentEvents';

// Feeds the chunks one by one, keeping the rest between them as the client does.
const eventsOf = (chunks: string[]) => {
  let rest = '';
  return chunks.flatMap((chunk) => {
    const split = splitServerSentEvents(rest, chunk);
    rest = split.rest;
    return split.events;
  });
};

describe('Splitting an OpenCode event stream', () => {
  it.each([
    ['one event in one chunk', ['data: a\n\n'], ['data: a']],
    ['two events in one chunk', ['data: a\n\ndata: b\n\n'], ['data: a', 'data: b']],
    ['an event split across two chunks', ['data: ', 'a\n\n'], ['data: a']],
    ['a blank line split across two chunks', ['data: a\n', '\n'], ['data: a']],
    ['CRLF line ends', ['data: a\r\n\r\n'], ['data: a']],
    ['a CRLF split across two chunks', ['data: a\r', '\n\r\n'], ['data: a']],
    ['a CRLF blank line split across two chunks', ['data: a\r\n\r', '\n'], ['data: a']],
    ['an unfinished event', ['data: a\n'], []],
  ])('finds %s', (_case, chunks, events) => {
    expect(eventsOf(chunks)).toEqual(events);
  });
  it('keeps what it has not finished as the rest', () => {
    expect(splitServerSentEvents('', 'data: a\n\ndata: bc')).toEqual({
      events: ['data: a'],
      rest: 'data: bc',
    });
  });
});
