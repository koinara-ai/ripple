import { describe, expect, it } from 'bun:test';
import type { Era, WaitEnd, WorkerReport } from '../load-test/protocol';
import { judgeStore } from '../load-test/results';
import {
  analyseStorm,
  firstEndAfter,
  groupOf,
  type Marked,
  type StormFacts,
  sliceSince,
} from '../load-test/wait-storm-analysis';

const mark = (label: string, delivery: number, waitEnds: number): Marked => ({
  type: 'marked',
  label,
  at: 0,
  delivery,
  waitEnds,
});

const report = (overrides: Partial<WorkerReport>): WorkerReport => ({
  calls: {},
  errors: {},
  delivery: [],
  answerRoundTrip: [],
  sent: [],
  delivered: [],
  waitEnds: [],
  stuckWaits: 0,
  batches: {
    maxCharacters: 0,
    maxMessages: 0,
    overBudget: 0,
    emptyWithUnread: 0,
    unreadLeftMax: 0,
  },
  retries: [],
  connectMilliseconds: [],
  cpuMilliseconds: 0,
  ...overrides,
});

const facts = (overrides: Partial<StormFacts> = {}): StormFacts => ({
  eraOf: new Map<string, Era>([
    ['agent-1', 'modern'],
    ['agent-2', 'legacy'],
    ['agent-3', 'modern'],
    ['agent-4', 'legacy'],
  ]),
  burst: {},
  tokens: { rotated: [], removed: [], actedAt: {} },
  killed: new Set(),
  ...overrides,
});

const noStore = judgeStore([], { sent: [], delivered: [] }, new Set());

describe('The wait storm records', () => {
  it('cuts out what was recorded between two marks', () => {
    const items = [1, 2, 3, 4, 5];

    const slice = sliceSince(items, mark('start', 1, 0), mark('end', 3, 0), 'delivery');

    expect(slice).toEqual([2, 3]);
  });
  it('leaves the end open when the end mark is missing', () => {
    const items = [1, 2, 3, 4, 5];

    const slice = sliceSince(items, mark('start', 3, 0), undefined, 'delivery');

    expect(slice).toEqual([4, 5]);
  });
  it('cuts out nothing from a process that never marked the start', () => {
    const items = [1, 2, 3, 4, 5];

    const slice = sliceSince(items, undefined, mark('end', 2, 0), 'delivery');

    expect(slice).toEqual([]);
  });
  it("finds an agent's first wait that ended other than empty after its token changed", () => {
    const ends: WaitEnd[] = [
      { agent: 'agent-1', at: 5, outcome: 'refused', code: 'token_invalid' },
      { agent: 'agent-1', at: 12, outcome: 'empty' },
      { agent: 'agent-2', at: 13, outcome: 'aborted' },
      { agent: 'agent-1', at: 14, outcome: 'refused', code: 'token_invalid' },
    ];

    const end = firstEndAfter(ends, 'agent-1', 10);

    expect(end).toEqual({ agent: 'agent-1', at: 14, outcome: 'refused', code: 'token_invalid' });
  });
});

describe('The wait storm groups of messages not delivered', () => {
  const storm = facts({
    tokens: { rotated: ['agent-3'], removed: ['agent-1'], actedAt: {} },
    killed: new Set(['agent-2']),
  });

  it.each([
    ['a killed client, with its era', 'agent-2', 'killed-client:legacy'],
    ['a rotated token', 'agent-3', 'rotated-or-removed'],
    ['a removed agent', 'agent-1', 'rotated-or-removed'],
    ['its era otherwise', 'agent-4', 'legacy'],
    ['an agent of no known era', 'agent-9', 'unknown'],
  ])('puts a recipient under %s', (_, recipient, group) => {
    const grouped = groupOf(recipient, storm);

    expect(grouped).toBe(group);
  });
});

describe('The wait storm analysis', () => {
  it('counts the waits that ended while cancelling, by era and outcome', () => {
    const waitEnds: WaitEnd[] = [
      { agent: 'agent-1', at: 1, outcome: 'empty' },
      { agent: 'agent-1', at: 2, outcome: 'aborted' },
      { agent: 'agent-2', at: 3, outcome: 'aborted' },
      { agent: 'agent-2', at: 4, outcome: 'refused', code: 'not_found' },
      { agent: 'agent-2', at: 5, outcome: 'aborted' },
    ];
    const marks = {
      'cancel-start': mark('cancel-start', 0, 1),
      'cancel-end': mark('cancel-end', 0, 4),
    };

    const analysis = analyseStorm([{ report: report({ waitEnds }), marks }], facts(), noStore);

    expect(analysis.cancelledWaits.endsByEraAndOutcome).toEqual({
      'modern:aborted': 1,
      'legacy:aborted': 1,
      'legacy:refused:not_found': 1,
    });
  });
  it('gives the deliveries of the burst from every client process', () => {
    const marks = {
      'burst-start': mark('burst-start', 1, 0),
      'burst-end': mark('burst-end', 3, 0),
    };
    const records = [
      { report: report({ delivery: [100, 1, 2, 100] }), marks },
      { report: report({ delivery: [100, 3, 4] }), marks },
    ];

    const analysis = analyseStorm(records, facts(), noStore);

    expect(analysis.burstToAll.delivery).toMatchObject({ count: 4, max: 4 });
  });
  it('counts the waits ended with token_invalid after a rotation or a removal', () => {
    const waitEnds: WaitEnd[] = [
      { agent: 'agent-1', at: 130, outcome: 'refused', code: 'token_invalid' },
      { agent: 'agent-2', at: 260, outcome: 'failed' },
    ];
    const tokens = {
      rotated: ['agent-1'],
      removed: ['agent-2', 'agent-3'],
      actedAt: { 'agent-1': 100, 'agent-2': 200, 'agent-3': 300 },
    };

    const analysis = analyseStorm(
      [{ report: report({ waitEnds }), marks: {} }],
      facts({ tokens }),
      noStore,
    );

    expect(analysis.tokens).toMatchObject({
      rotated: 1,
      removed: 2,
      endedWithTokenInvalid: 1,
      otherEnds: [{ agent: 'agent-2', outcome: 'failed', milliseconds: 60 }],
      notEnded: 1,
      endLatency: { count: 2, max: 60 },
    });
  });
  it('groups the messages not delivered by their recipients', () => {
    const store = judgeStore(
      [
        {
          id: 'msg_a',
          state: 'unread',
          sender: 'agent-1',
          recipient: 'agent-2',
          idempotencyKey: null,
        },
        {
          id: 'msg_b',
          state: 'read',
          sender: 'agent-1',
          recipient: 'agent-4',
          idempotencyKey: null,
        },
        {
          id: 'msg_c',
          state: 'read',
          sender: 'agent-1',
          recipient: 'agent-4',
          idempotencyKey: null,
        },
      ],
      { sent: ['msg_a', 'msg_b', 'msg_c'], delivered: [] },
      new Set(),
    );

    const analysis = analyseStorm([], facts({ killed: new Set(['agent-2']) }), store);

    expect(analysis.notDeliveredByRecipient).toEqual({
      unread: { 'killed-client:legacy': 1 },
      readNotReturned: { legacy: 2 },
    });
  });
});
