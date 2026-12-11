import { describe, expect, it } from 'bun:test';
import { quietAfter } from '../herdr-verdict';
import type { MessageSummary } from '../real-run-conversation';

const note = (state: string): MessageSummary => ({
  id: 'msg_note',
  kind: 'note',
  from: 'coordinator',
  to: 'builder',
  sent_at: '2026-01-01T00:00:00.000Z',
  state,
});

describe('The quiet of a Herdr run', () => {
  it('starts again when a message changes state', () => {
    const before = quietAfter({ conversation: '', since: 0 }, [note('unread')], 1_000);

    const after = quietAfter(before, [note('read')], 5_000);

    expect(after.since).toBe(5_000);
  });
  it('keeps its start while nothing changes', () => {
    const before = quietAfter({ conversation: '', since: 0 }, [note('read')], 1_000);

    const after = quietAfter(before, [note('read')], 5_000);

    expect(after.since).toBe(1_000);
  });
});
