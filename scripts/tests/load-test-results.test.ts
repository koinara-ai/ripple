import { describe, expect, it } from 'bun:test';
import { parseOptions } from '../load-test/options';
import { basePlan, type RunSettings } from '../load-test/plans';
import type { RetryKey, WorkerReport } from '../load-test/protocol';
import { Recorder } from '../load-test/recorder';
import {
  cpuSeconds,
  type DaemonSample,
  type LoadWindow,
  summarizeResources,
} from '../load-test/resources';
import {
  composeResult,
  judgeStore,
  type Measured,
  mergeReports,
  type RunResult,
  type StoredMessage,
  summarizeRetries,
} from '../load-test/results';
import { summarize } from '../load-test/stats';
import { renderRow, renderSummary, summaryColumns } from '../load-test/summary';

const stored = (
  id: string,
  state: string,
  recipient = 'agent-2',
  idempotencyKey: string | null = null,
  sender = 'agent-1',
): StoredMessage => ({ id, state, sender, recipient, idempotencyKey });

const noUnreportedAgents = new Set<string>();

const always: LoadWindow = { started: Number.NEGATIVE_INFINITY, ended: Number.POSITIVE_INFINITY };

const callsAt = (...ats: number[]) => ats.map((at) => ({ at, milliseconds: at / 1_000 }));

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

const sample = (at: number, cpu: number, overrides: Partial<DaemonSample> = {}): DaemonSample => ({
  at,
  rssMegabytes: 100,
  cpuSeconds: cpu,
  fileDescriptors: undefined,
  storeMegabytes: 1,
  walMegabytes: 0,
  ...overrides,
});

const settings = (): RunSettings => ({
  options: parseOptions(['--scenario', 'steady']) as RunSettings['options'],
  label: 'steady-10',
  agents: 2,
  bodySize: 200,
});

const measured = (overrides: Partial<Measured>): Measured => ({
  settings: settings(),
  agents: [
    basePlan(settings(), 'agent-1', 'token', 0),
    basePlan(settings(), 'agent-2', 'token', 1),
  ],
  workers: 1,
  merged: mergeReports([]),
  store: judgeStore([], { sent: [], delivered: [] }, noUnreportedAgents),
  samples: [],
  stop: { exitCode: 0, milliseconds: 20, killed: false },
  loadWindow: { started: 0, ended: 10_000 },
  connectFailures: {},
  notes: [],
  scenarioFigures: {},
  ...overrides,
});

describe('The load test store check', () => {
  it('finds a message never delivered that the store still holds unread', () => {
    const check = judgeStore(
      [stored('msg_a', 'unread')],
      { sent: ['msg_a'], delivered: [] },
      noUnreportedAgents,
    );

    expect(check.notDelivered).toEqual({ unread: ['msg_a'], readNotReturned: [], missing: [] });
  });
  it('finds a message never delivered that the store says was read or acknowledged', () => {
    const check = judgeStore(
      [stored('msg_a', 'read'), stored('msg_b', 'acknowledged')],
      { sent: ['msg_a', 'msg_b'], delivered: [] },
      noUnreportedAgents,
    );

    expect(check.notDelivered).toEqual({
      unread: [],
      readNotReturned: ['msg_a', 'msg_b'],
      missing: [],
    });
  });
  it('finds a message whose receipt the store does not hold', () => {
    const check = judgeStore([], { sent: ['msg_a'], delivered: [] }, noUnreportedAgents);

    expect(check.notDelivered).toEqual({ unread: [], readNotReturned: [], missing: ['msg_a'] });
  });
  it('names the recipient of every message not delivered', () => {
    const check = judgeStore(
      [stored('msg_a', 'unread', 'agent-7'), stored('msg_b', 'acknowledged', 'agent-8')],
      { sent: ['msg_a', 'msg_b'], delivered: ['msg_b'] },
      noUnreportedAgents,
    );

    expect(check.recipientOf).toEqual({ msg_a: 'agent-7' });
  });
  it('counts apart the messages to agents whose client process sent no report', () => {
    const check = judgeStore(
      [stored('msg_a', 'unread', 'agent-7'), stored('msg_b', 'unread', 'agent-8')],
      { sent: ['msg_a', 'msg_b'], delivered: [] },
      new Set(['agent-7']),
    );

    expect([check.toUnreportedAgents, check.notDelivered.unread]).toEqual([1, ['msg_b']]);
  });
  it('names no recipient for a message to an agent of a silent process', () => {
    const check = judgeStore(
      [stored('msg_a', 'unread', 'agent-3'), stored('msg_b', 'unread', 'agent-4')],
      { sent: ['msg_a', 'msg_b'], delivered: [] },
      new Set(['agent-3']),
    );

    expect(check.recipientOf).toEqual({ msg_b: 'agent-4' });
  });
  it('counts the idempotency keys one sender stored twice', () => {
    const messages = [
      stored('msg_a', 'unread', 'agent-2', 'key-1'),
      stored('msg_b', 'unread', 'agent-2', 'key-1'),
      stored('msg_c', 'unread', 'agent-2', 'key-2'),
      stored('msg_d', 'unread', 'agent-1', 'key-2', 'agent-2'),
      stored('msg_e', 'unread'),
      stored('msg_f', 'unread'),
    ];

    const check = judgeStore(messages, { sent: [], delivered: [] }, noUnreportedAgents);

    expect(check.duplicateIdempotencyKeys).toBe(1);
  });
  it('counts the messages by state and the deliveries made twice', () => {
    const check = judgeStore(
      [stored('msg_a', 'acknowledged'), stored('msg_b', 'acknowledged'), stored('msg_c', 'read')],
      { sent: ['msg_a', 'msg_b', 'msg_c'], delivered: ['msg_a', 'msg_b', 'msg_b', 'msg_c'] },
      noUnreportedAgents,
    );

    expect(check).toMatchObject({
      messages: 3,
      byState: { acknowledged: 2, read: 1 },
      duplicated: ['msg_b'],
    });
  });
});

describe('The load test retries summary', () => {
  const retry = (key: string, stored: number, ids: string[]): RetryKey => ({
    key,
    stored,
    replays: 0,
    ids,
    errors: {},
  });

  it('sums what every agent stored under a key', () => {
    const retries = [
      retry('key-1', 1, ['msg_a']),
      retry('key-1', 0, ['msg_a']),
      retry('key-2', 1, ['msg_b']),
      retry('key-2', 1, ['msg_c']),
      retry('key-3', 0, []),
    ];

    const summary = summarizeRetries(retries);

    expect(summary).toEqual({ keys: 3, storedOnce: 1, storedTwiceOrMore: 1, oneIdPerKey: 1 });
  });
});

describe('The load test merge of client reports', () => {
  it('joins the samples of each tool and adds the errors', () => {
    const reports = [
      report({ calls: { send: callsAt(1, 2), wait: callsAt(5) }, errors: { not_found: 1 } }),
      report({ calls: { send: callsAt(3) }, errors: { not_found: 2, recipient_removed: 1 } }),
    ];

    const merged = mergeReports(reports);

    expect([merged.calls, merged.errors]).toEqual([
      { send: callsAt(1, 2, 3), wait: callsAt(5) },
      { not_found: 3, recipient_removed: 1 },
    ]);
  });
  it("joins every client's deliveries, answer round trips, connections and retries", () => {
    const retry = (key: string) => ({ key, stored: 1, replays: 0, ids: [key], errors: {} });
    const reports = [
      report({
        delivery: [1],
        answerRoundTrip: [10],
        connectMilliseconds: [100],
        retries: [retry('a')],
      }),
      report({
        delivery: [2],
        answerRoundTrip: [20],
        connectMilliseconds: [200],
        retries: [retry('b')],
      }),
    ];

    const merged = mergeReports(reports);

    expect(merged).toMatchObject({
      delivery: [1, 2],
      answerRoundTrip: [10, 20],
      connect: [100, 200],
      retries: [retry('a'), retry('b')],
    });
  });
  it("adds every client's stuck waits and empty batches with unread", () => {
    const batches = { maxCharacters: 0, maxMessages: 0, overBudget: 0, unreadLeftMax: 0 };
    const reports = [
      report({ stuckWaits: 2, batches: { ...batches, emptyWithUnread: 3 } }),
      report({ stuckWaits: 5, batches: { ...batches, emptyWithUnread: 4 } }),
    ];

    const merged = mergeReports(reports);

    expect([merged.stuckWaits, merged.batches.emptyWithUnread]).toEqual([7, 7]);
  });
  it('merges the deliveries of a whole soak', () => {
    const delivered = Array.from({ length: 700_000 }, (_, index) => `msg_${index}`);

    const merged = mergeReports([report({ delivered, sent: delivered })]);

    expect([merged.delivered.length, merged.sent.length]).toEqual([700_000, 700_000]);
  });
  it('keeps the largest batch and adds the batches over budget', () => {
    const batch = { maxCharacters: 900, maxMessages: 4, overBudget: 1, emptyWithUnread: 0 };
    const reports = [
      report({ batches: { ...batch, unreadLeftMax: 7 } }),
      report({ batches: { ...batch, maxCharacters: 1_200, maxMessages: 3, unreadLeftMax: 2 } }),
    ];

    const merged = mergeReports(reports);

    expect(merged.batches).toEqual({
      maxCharacters: 1_200,
      maxMessages: 4,
      overBudget: 2,
      emptyWithUnread: 0,
      unreadLeftMax: 7,
    });
  });
});

describe('The load test recorder', () => {
  const batchesOf = (recorder: Recorder) => recorder.report(0).batches;

  it('counts a batch over 50,000 characters as over budget', () => {
    const recorder = new Recorder();

    recorder.recordBatchTaken(3, 0, 50_001);

    expect(batchesOf(recorder).overBudget).toBe(1);
  });
  it('keeps a batch of exactly 50,000 characters within budget', () => {
    const recorder = new Recorder();

    recorder.recordBatchTaken(3, 0, 50_000);

    expect(batchesOf(recorder).overBudget).toBe(0);
  });
  it('keeps the largest batch and the most unread left', () => {
    const recorder = new Recorder();

    recorder.recordBatchTaken(4, 9, 1_000);
    recorder.recordBatchTaken(10, 2, 3_000);
    recorder.recordBatchTaken(2, 5, 2_000);

    expect(batchesOf(recorder)).toMatchObject({
      maxMessages: 10,
      maxCharacters: 3_000,
      unreadLeftMax: 9,
    });
  });
  it('counts an empty batch while messages are unread', () => {
    const recorder = new Recorder();

    recorder.recordBatchTaken(0, 3, 40);
    recorder.recordBatchTaken(0, 0, 40);

    expect(batchesOf(recorder)).toEqual({
      maxCharacters: 0,
      maxMessages: 0,
      overBudget: 0,
      emptyWithUnread: 1,
      unreadLeftMax: 0,
    });
  });
  it('marks how far its deliveries and wait ends have grown', () => {
    const recorder = new Recorder();
    for (const milliseconds of [1, 2, 3]) {
      recorder.recordDelivery(milliseconds);
    }
    recorder.recordWaitEnd({ agent: 'agent-1', at: 0, outcome: 'empty' });

    const marks = recorder.marks();

    expect(marks).toEqual({ delivery: 3, waitEnds: 1 });
  });
  it('counts its stuck waits', () => {
    const recorder = new Recorder();

    recorder.recordStuckWait();
    recorder.recordStuckWait();

    expect(recorder.report(0).stuckWaits).toBe(2);
  });
});

describe('The load test result', () => {
  it('gives the calls of each tool completed during the load, a second', () => {
    const calls = { send: callsAt(500, 1_000, 2_000, 2_500, 3_000, 3_500), wait: callsAt(1_500) };
    const merged = mergeReports([report({ calls })]);

    const result = composeResult(
      measured({ merged, loadWindow: { started: 1_000, ended: 3_000 } }),
    );

    expect(result.throughput).toEqual({ send: 2, wait: 0.5 });
  });
  it('gives the latency of the calls completed during the load', () => {
    const merged = mergeReports([report({ calls: { send: callsAt(500, 1_000, 2_000, 3_500) } })]);

    const result = composeResult(
      measured({ merged, loadWindow: { started: 1_000, ended: 3_000 } }),
    );

    expect(result.latency.send).toMatchObject({ count: 2, p50: 1, max: 2 });
  });
  it('gives the deliveries, answer round trips, stuck waits, errors, retries and eras the clients reported', () => {
    const retry = { key: 'key-1', stored: 1, replays: 0, ids: ['msg_a'], errors: {} };
    const merged = mergeReports([
      report({
        delivery: [11],
        answerRoundTrip: [22, 23],
        connectMilliseconds: [33, 34, 35],
        stuckWaits: 4,
        errors: { 'wait:token_invalid': 5 },
        retries: [retry],
      }),
    ]);

    const result = composeResult(measured({ merged }));

    expect(result).toMatchObject({
      delivery: { count: 1, p50: 11 },
      answerRoundTrip: { count: 2, p50: 22 },
      connect: { count: 3, p50: 34 },
      stuckWaits: 4,
      errors: { 'wait:token_invalid': 5 },
      retries: { keys: 1, storedOnce: 1, storedTwiceOrMore: 0, oneIdPerKey: 1 },
      eras: { modern: 1, legacy: 1 },
    });
  });
  it("averages the daemon's CPU over the load window only", () => {
    const samples = [sample(0, 0), sample(1_000, 0.9), sample(2_000, 1.2), sample(3_000, 1.5)];

    const result = composeResult(
      measured({ samples, loadWindow: { started: 1_000, ended: 3_000 } }),
    );

    expect(result.resources.cpuAveragePercent).toBe(30);
  });
  it("gives the clients' CPU over the time the daemon was sampled", () => {
    const merged = mergeReports([
      report({ cpuMilliseconds: 3_000 }),
      report({ cpuMilliseconds: 1_000 }),
    ]);
    const samples = [sample(0, 0), sample(5_000, 1), sample(10_000, 2)];

    const result = composeResult(
      measured({ merged, samples, loadWindow: { started: 0, ended: 4_000 } }),
    );

    expect(result.generatorCpuPercent).toBe(40);
  });
  it("gives the clients' CPU over the load when the daemon was sampled once", () => {
    const merged = mergeReports([report({ cpuMilliseconds: 2_000 })]);

    const result = composeResult(
      measured({ merged, samples: [sample(0, 0)], loadWindow: { started: 0, ended: 4_000 } }),
    );

    expect(result.generatorCpuPercent).toBe(50);
  });
});

describe('The load test summary row', () => {
  const resultOf = (
    store: RunResult['store'],
    delivery: RunResult['delivery'],
    overrides: Partial<RunResult> = {},
  ) => ({ ...composeResult(measured({ store })), delivery, ...overrides });
  const noStore = judgeStore([], { sent: [], delivered: [] }, noUnreportedAgents);
  const cellsOf = (result: RunResult) => {
    const cells = renderRow(result).split(' | ');
    expect(cells).toHaveLength(summaryColumns.length);
    return Object.fromEntries(summaryColumns.map((column, index) => [column, cells[index]]));
  };

  it('counts as not delivered the messages unread, read but not returned, and missing', () => {
    const store = judgeStore(
      [stored('msg_a', 'unread'), stored('msg_b', 'read')],
      { sent: ['msg_a', 'msg_b', 'msg_c'], delivered: [] },
      noUnreportedAgents,
    );

    const cells = cellsOf(resultOf(store, summarize([1])));

    expect(cells['Not delivered']).toBe('3');
  });
  it('shows apart from those not delivered the messages whose deliveries are unknown', () => {
    const store = judgeStore(
      [stored('msg_a', 'unread', 'agent-2'), stored('msg_b', 'unread', 'agent-3')],
      { sent: ['msg_a', 'msg_b'], delivered: [] },
      new Set(['agent-3']),
    );

    const cells = cellsOf(resultOf(store, summarize([1])));

    expect(cells['Not delivered']).toBe('1 (+1 unknown)');
  });
  it('shows the deliveries made twice and the stuck waits in their own columns', () => {
    const store = judgeStore(
      [stored('msg_a', 'acknowledged')],
      { sent: ['msg_a'], delivered: ['msg_a', 'msg_a'] },
      noUnreportedAgents,
    );

    const cells = cellsOf(resultOf(store, summarize([1]), { stuckWaits: 3 }));

    expect([cells.Dup, cells.Stuck]).toEqual(['1', '3']);
  });
  it('shows a latency of 100 ms and more in whole milliseconds, and less with one decimal', () => {
    const cells = [summarize([99.94]), summarize([100]), summarize([120.4])].map(
      (latency) => cellsOf(resultOf(noStore, latency))['delivery p50'],
    );

    expect(cells).toEqual(['99.9', '100', '120']);
  });
  it('puts each figure under its column', () => {
    const composed = composeResult(measured({}));
    const result: RunResult = {
      ...composed,
      label: 'steady-7-agents-333-chars',
      agents: 7,
      bodySize: 333,
      throughput: { send: 1.1, reply: 2.2, acknowledge: 3.3, wait: 9.9 },
      delivery: summarize([4.4]),
      latency: { send: summarize([5.5]), wait: summarize([8.8]) },
      resources: {
        ...composed.resources,
        rssPeakMegabytes: 66.4,
        rssEndMegabytes: 10,
        cpuAveragePercent: 12.4,
        fileDescriptorsPeak: 77,
        walPeakMegabytes: 1.24,
      },
      errors: { 'wait:token_invalid': 2, 'send:recipient_removed': 3 },
      store: judgeStore(
        [stored('msg_a', 'acknowledged'), stored('msg_b', 'unread')],
        { sent: ['msg_a', 'msg_b'], delivered: ['msg_a', 'msg_a'] },
        noUnreportedAgents,
      ),
      stuckWaits: 6,
    };

    const cells = cellsOf(result);

    expect(cells).toEqual({
      Run: 'steady-7-agents-333-chars',
      Agents: '7',
      Body: '333',
      'send/s': '1.1',
      'reply/s': '2.2',
      'ack/s': '3.3',
      'delivery p50': '4.4',
      'delivery p95': '4.4',
      'delivery p99': '4.4',
      'send p50': '5.5',
      'send p95': '5.5',
      'send p99': '5.5',
      'RSS MB': '66',
      'CPU %': '12',
      FDs: '77',
      'WAL MB': '1.2',
      Errors: '5',
      'Not delivered': '1',
      Dup: '1',
      Stuck: '6',
    });
  });
  it('shows a dash for descriptors that were never counted', () => {
    const result = resultOf(noStore, summarize([1]));
    const resources = { ...result.resources, fileDescriptorsPeak: undefined };

    const cells = cellsOf({ ...result, resources });

    expect(cells.FDs).toBe('–');
  });
  it('shows a dash for a latency without samples', () => {
    const cells = cellsOf(resultOf(noStore, summarize([])));

    expect([cells['delivery p50'], cells['delivery p95'], cells['delivery p99']]).toEqual([
      '–',
      '–',
      '–',
    ]);
  });
  it('shows a dash for a latency that is not a number', () => {
    const latency = { ...summarize([1, 2]), p99: Number.NaN };

    const cells = cellsOf(resultOf(noStore, latency));

    expect([cells['delivery p50'], cells['delivery p95'], cells['delivery p99']]).toEqual([
      '1.0',
      '2.0',
      '–',
    ]);
  });
  it('shows a dash for a CPU average the load window could not give', () => {
    const result = resultOf(noStore, summarize([1]));
    const resources = { ...result.resources, cpuAveragePercent: undefined };

    const cells = cellsOf({ ...result, resources });

    expect(cells['CPU %']).toBe('–');
  });
});

describe('The load test resources', () => {
  it.each([
    ['minutes and seconds', '1:02.50', 62.5],
    ['hours', '01:00:00.00', 3_600],
    ['days', '2-03:00:00.00', 183_600],
  ])("reads ps's CPU time in %s", (_, text, seconds) => {
    const read = cpuSeconds(text);

    expect(read).toBe(seconds);
  });
  it("gives the daemon's average and peak CPU between samples", () => {
    const samples = [sample(0, 0), sample(1_000, 0.2), sample(2_000, 1.2), sample(4_000, 1.6)];

    const summary = summarizeResources(samples, always);

    expect([summary.cpuAveragePercent, summary.cpuPeakPercent]).toEqual([40, 100]);
  });
  it("averages the daemon's CPU over the load only, and takes its peak over every sample", () => {
    const samples = [sample(0, 0), sample(1_000, 0.9), sample(2_000, 1.2), sample(3_000, 1.5)];

    const summary = summarizeResources(samples, { started: 1_000, ended: 3_000 });

    expect([summary.cpuAveragePercent, summary.cpuPeakPercent]).toEqual([30, 90]);
  });
  it('gives the memory at the start, the peak and the end, and the largest WAL', () => {
    const samples = [
      sample(0, 0, { rssMegabytes: 80, walMegabytes: 1 }),
      sample(1_000, 0, { rssMegabytes: 140, walMegabytes: 4 }),
      sample(2_000, 0, { rssMegabytes: 120, walMegabytes: 2, storeMegabytes: 9 }),
    ];

    const summary = summarizeResources(samples, always);

    expect(summary).toMatchObject({
      rssStartMegabytes: 80,
      rssPeakMegabytes: 140,
      rssEndMegabytes: 120,
      walPeakMegabytes: 4,
      storeMegabytes: 9,
    });
  });
  it('gives the peak of the file descriptors counted, and none when none was', () => {
    const counted = [
      sample(0, 0, { fileDescriptors: 30 }),
      sample(1_000, 0),
      sample(2_000, 0, { fileDescriptors: 42 }),
    ];

    const peaks = [
      summarizeResources(counted, always),
      summarizeResources([sample(0, 0)], always),
    ].map((summary) => summary.fileDescriptorsPeak);

    expect(peaks).toEqual([42, undefined]);
  });
  it('gives no CPU average with fewer than two samples in the load, and no peak for one sample', () => {
    const samples = [sample(0, 0), sample(1_000, 0.5), sample(5_000, 1)];

    const summaries = [
      summarizeResources([sample(0, 3)], always),
      summarizeResources(samples, { started: 900, ended: 2_000 }),
    ];

    expect(summaries.map((summary) => summary.cpuAveragePercent)).toEqual([undefined, undefined]);
    expect(summaries[0]?.cpuPeakPercent).toBe(0);
  });
});

describe('The load test summary', () => {
  it('says when the daemon had to be killed because it did not end on SIGTERM', () => {
    const result = composeResult(
      measured({ stop: { exitCode: 137, milliseconds: 30_000, killed: true } }),
    );

    const summary = renderSummary([result], '0.2.0');

    expect(summary).toContain(
      '- stop: the daemon did not end within 30 s of SIGTERM and was killed (exit 137)',
    );
  });
  it('lists the connections that failed beside the errors', () => {
    const result = composeResult(measured({ connectFailures: { 'TypeError: ECONNRESET': 151 } }));

    const summary = renderSummary([result], '0.2.0');

    expect(summary).toContain('- connect failed `TypeError: ECONNRESET`: 151');
  });
  it('writes no section for a run without errors, failed connections, notes or a killed stop', () => {
    const result = composeResult(measured({}));

    const summary = renderSummary([result], '0.2.0');

    expect(summary).not.toContain(`## ${result.label}`);
  });
});
