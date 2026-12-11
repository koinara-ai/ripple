import { describe, expect, it } from 'bun:test';
import { checkFlow, type MessageSummary } from '../real-run-conversation';

const message = (kind: string, from: string, to: string): MessageSummary => ({
  id: `msg_${kind}_${from}`,
  kind,
  from,
  to,
  sent_at: '2026-01-01T00:00:00.000Z',
  state: 'read',
});

const fullFlow = [
  message('note', 'coordinator', 'builder'),
  message('question', 'builder', 'coordinator'),
  message('answer', 'coordinator', 'builder'),
  message('result', 'builder', 'coordinator'),
];

describe('The flow of a real run', () => {
  it('holds a handover, a question, its answer and a result, each the right way round', () => {
    const flow = checkFlow(fullFlow);

    expect(Object.values(flow)).toEqual([true, true, true, true]);
  });
  it('misses the question when only the coordinator asked one', () => {
    const summaries = [
      ...fullFlow.filter((summary) => summary.kind !== 'question'),
      message('question', 'coordinator', 'builder'),
    ];

    const flow = checkFlow(summaries);

    expect(flow['builder asked the coordinator (question)']).toBe(false);
  });
  it('misses the result when it went to the builder', () => {
    const summaries = [
      ...fullFlow.filter((summary) => summary.kind !== 'result'),
      message('result', 'coordinator', 'builder'),
    ];

    const flow = checkFlow(summaries);

    expect(flow['builder delivered its result (result)']).toBe(false);
  });
});
