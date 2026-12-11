import { describe, expect, it } from 'bun:test';
import type { AgentStatus } from '../herdr';
import { herdrRunIsOver } from '../herdr-verdict';
import type { MessageSummary } from '../real-run-conversation';

const settled = { coordinator: 'idle', builder: 'done' } as const;

const summary = (kind: string, state: string): MessageSummary => ({
  id: `msg_${kind}`,
  kind,
  from: kind === 'note' ? 'coordinator' : 'builder',
  to: kind === 'note' ? 'builder' : 'coordinator',
  sent_at: '2026-01-01T00:00:00.000Z',
  state,
});

const acknowledged = [summary('note', 'acknowledged'), summary('result', 'acknowledged')];

describe('The end of a Herdr run', () => {
  it('comes once the acknowledged conversation has been quiet for 30 s', () => {
    const state = { summaries: acknowledged, quietMilliseconds: 30_000, statuses: settled };

    const over = herdrRunIsOver(state);

    expect(over).toBe(true);
  });
  it('waits while the conversation changed in the last 30 s', () => {
    const state = { summaries: acknowledged, quietMilliseconds: 29_999, statuses: settled };

    const over = herdrRunIsOver(state);

    expect(over).toBe(false);
  });
  it('waits until the result is acknowledged', () => {
    const state = {
      summaries: [summary('note', 'acknowledged'), summary('result', 'read')],
      quietMilliseconds: 30_000,
      statuses: settled,
    };

    const over = herdrRunIsOver(state);

    expect(over).toBe(false);
  });
  it('waits while only the handover is acknowledged', () => {
    const state = {
      summaries: [summary('note', 'acknowledged')],
      quietMilliseconds: 30_000,
      statuses: settled,
    };

    const over = herdrRunIsOver(state);

    expect(over).toBe(false);
  });
  it.each([
    ['the builder is working', 'idle', 'working'],
    ['the coordinator is working', 'working', 'idle'],
    ["an agent is blocked on a person's dialog", 'idle', 'blocked'],
    ['a pane reports no status', 'unknown', 'idle'],
  ] as [string, AgentStatus, AgentStatus][])('waits while %s', (_case, coordinator, builder) => {
    const state = {
      summaries: acknowledged,
      quietMilliseconds: 30_000,
      statuses: { coordinator, builder },
    };

    const over = herdrRunIsOver(state);

    expect(over).toBe(false);
  });
});
