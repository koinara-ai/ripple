import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { countOutcomes, describeFailure, summarizeRetry } from '../load-test/load-agent';
import { parseOptions, UsageError, workersFor } from '../load-test/options';
import { eraOf } from '../load-test/plans';
import { loadBody, sentAtOf, shortestLoadBody } from '../load-test/protocol';
import { percentile, reconcile, summarize } from '../load-test/stats';
import { splitAgents } from '../load-test/workers';

describe('The load test statistics', () => {
  it('takes the nearest-rank percentile of sorted samples, rounding the rank up', () => {
    const sorted = Array.from({ length: 12 }, (_, index) => index + 1);

    const percentiles = [0.5, 0.95, 0.99].map((fraction) => percentile(sorted, fraction));

    expect(percentiles).toEqual([6, 12, 12]);
  });
  it('summarizes samples in any order', () => {
    const samples = [60, 9, 201];

    const summary = summarize(samples);

    expect(summary).toMatchObject({ count: 3, p50: 60, max: 201, mean: 90 });
  });
  it('summarizes no samples as empty', () => {
    const summary = summarize([]);

    expect(summary).toEqual({
      count: 0,
      p50: Number.NaN,
      p95: Number.NaN,
      p99: Number.NaN,
      max: Number.NaN,
      mean: Number.NaN,
    });
  });
  it('finds the messages sent but never delivered and those delivered twice', () => {
    const sent = ['msg_a', 'msg_b', 'msg_c'];
    const delivered = ['msg_a', 'msg_c', 'msg_c'];

    const outcome = reconcile(sent, delivered);

    expect(outcome).toEqual({ notDelivered: ['msg_b'], duplicated: ['msg_c'] });
  });
});

describe('The load test body', () => {
  it('carries its send time to the recipient', () => {
    const body = loadBody(1_765_000_000_123.456, 200);

    const sentAt = sentAtOf(body);

    expect(sentAt).toBe(1_765_000_000_123.456);
  });
  it('is as long as asked', () => {
    const body = loadBody(1_765_000_000_123.456, 19_990);

    expect(body).toHaveLength(19_990);
  });
  it('is as long as asked at its shortest', () => {
    const body = loadBody(1_765_000_000_123.456, 27);

    expect([body.length, shortestLoadBody]).toEqual([27, 27]);
  });
  it('gives no send time for a body it did not write', () => {
    const sentAt = sentAtOf('Should the migration keep the old column?');

    expect(sentAt).toBeUndefined();
  });
});

describe('The load test options', () => {
  it("takes the scenario's defaults", () => {
    const options = parseOptions(['--scenario', 'steady']);

    expect(options).toMatchObject({
      agents: [10, 50, 100, 250, 500],
      rate: 0.5,
      duration: 60,
      waitTimeout: 50,
      bodySizes: [200],
      legacyShare: 0.5,
      listen: true,
      sessions: 1,
      history: 0,
      build: true,
    });
  });
  it('reads several agent counts and body sizes', () => {
    const args = ['--scenario', 'large-bodies', '--agents', '5,10', '--body-size', '19990,4700'];

    const options = parseOptions(args);

    expect(options).toMatchObject({ agents: [5, 10], bodySizes: [19_990, 4_700] });
  });
  it('turns the listen streams and the build off', () => {
    const args = ['--scenario', 'soak', '--no-listen', '--no-build'];

    const options = parseOptions(args);

    expect(options).toMatchObject({ listen: false, build: false });
  });
  it('makes the results folder absolute, since harness sessions run in a folder of their own', () => {
    const options = parseOptions(['--scenario', 'harnesses', '--out', 'dist/load-test/runbook']);

    expect(options).toMatchObject({ out: join(process.cwd(), 'dist/load-test/runbook') });
  });
  it('builds nothing when another binary is named', () => {
    const args = ['--scenario', 'steady', '--binary', '/opt/ripple'];

    const options = parseOptions(args);

    expect(options).toMatchObject({ binary: '/opt/ripple', build: false });
  });
  it('takes a wait timeout of 1 to 600 seconds', () => {
    const shortest = parseOptions(['--scenario', 'steady', '--wait-timeout', '1']);
    const longest = parseOptions(['--scenario', 'steady', '--wait-timeout', '600']);

    expect([shortest, longest]).toMatchObject([{ waitTimeout: 1 }, { waitTimeout: 600 }]);
  });
  it.each([
    ['an unknown scenario', ['--scenario', 'chaos']],
    ['a share of legacy clients above one', ['--scenario', 'steady', '--legacy-share', '1.5']],
    [
      'a wait timeout of 0, which would poll without a pause',
      ['--scenario', 'steady', '--wait-timeout', '0'],
    ],
    ['a wait timeout above 600 seconds', ['--scenario', 'steady', '--wait-timeout', '601']],
    ['a wait timeout in fractions of a second', ['--scenario', 'steady', '--wait-timeout', '2.5']],
    ['a fraction of an agent', ['--scenario', 'steady', '--agents', '2.5']],
    ['a descriptor limit of 0', ['--scenario', 'steady', '--fd-limit', '0']],
    ['a soft descriptor limit of 0', ['--scenario', 'steady', '--fd-soft-limit', '0']],
    [
      'both descriptor limits',
      ['--scenario', 'steady', '--fd-limit', '256', '--fd-soft-limit', '256'],
    ],
    ['no client process', ['--scenario', 'steady', '--workers', '0']],
    ['a fan-in without a builder', ['--scenario', 'fan-in', '--agents', '1']],
    ['a history for one agent alone', ['--scenario', 'steady', '--agents', '1', '--history', '5']],
    ['a rate that is not a number', ['--scenario', 'steady', '--rate', 'fast']],
    ['no session per agent', ['--scenario', 'steady', '--sessions', '0']],
    ['a steady run of no agent', ['--scenario', 'steady', '--agents', '0']],
    ['an empty history', ['--scenario', 'steady', '--history', '']],
    ['no scenario', ['--agents', '10']],
    ['a sampling interval of 0', ['--scenario', 'steady', '--sample-ms', '0']],
    ['an unknown option', ['--scenario', 'steady', '--agent', '10']],
    ['a body shorter than its header', ['--scenario', 'steady', '--body-size', '26']],
  ])('refuses %s', (_, args) => {
    const parse = () => parseOptions(args);

    expect(parse).toThrow(UsageError);
  });
  it('takes every agent on the 2025-06-18 era, and the shortest body', () => {
    const options = parseOptions([
      '--scenario',
      'steady',
      '--legacy-share',
      '1',
      '--body-size',
      '27',
    ]);

    expect(options).toMatchObject({ legacyShare: 1, bodySizes: [27] });
  });
  it('reads a soft open-file limit apart from the soft and hard one', () => {
    const options = parseOptions(['--scenario', 'steady', '--fd-soft-limit', '256']);

    expect(options).toMatchObject({ fileDescriptorLimit: undefined, fileDescriptorSoftLimit: 256 });
  });
  it('takes a steady run of one agent', () => {
    const options = parseOptions(['--scenario', 'steady', '--agents', '1']);

    expect(options).toMatchObject({ agents: [1] });
  });
  it.each([
    ['a negative rate', '--rate=-1', '--rate must be a number of 0 or more'],
    [
      'a negative share of legacy clients',
      '--legacy-share=-0.5',
      '--legacy-share must be a number of 0 or more',
    ],
  ])('refuses %s with its own rule', (_, option, message) => {
    const parse = () => parseOptions(['--scenario', 'steady', option]);

    expect(parse).toThrow(message);
  });
  it('asks for the help', () => {
    const options = parseOptions(['--help']);

    expect(options).toBe('help');
  });
  it('gives one client process per 50 agents, at most 8', () => {
    const counts = [10, 120, 900];

    const workers = counts.map((agents) => workersFor(agents, undefined));

    expect(workers).toEqual([1, 3, 8]);
  });
  it('starts a second client process past 50 agents', () => {
    const workers = [50, 51].map((agents) => workersFor(agents, undefined));

    expect(workers).toEqual([1, 2]);
  });
  it('takes the number of client processes asked for', () => {
    const workers = workersFor(100, 3);

    expect(workers).toBe(3);
  });
});

describe('The load test agents', () => {
  it('alternates the protocol eras at a share of one half', () => {
    const indexes = [0, 1, 2, 3];

    const eras = indexes.map((index) => eraOf(index, 0.5));

    expect(eras).toEqual(['modern', 'legacy', 'modern', 'legacy']);
  });
  it('puts every agent in one era at the shares of zero and one', () => {
    const eras = [eraOf(3, 0), eraOf(3, 1)];

    expect(eras).toEqual(['modern', 'legacy']);
  });
  it('gives every client process agents of both eras', () => {
    const agents = [0, 1, 2, 3, 4, 5, 6, 7].map((index) => ({ era: eraOf(index, 0.5) }));

    const slices = splitAgents(agents, 2);

    expect(slices.map((slice) => new Set(slice.map((agent) => agent.era)).size)).toEqual([2, 2]);
  });
  it('starts no client process without agents', () => {
    const agents = ['agent-1', 'agent-2', 'agent-3'];

    const slices = splitAgents(agents, 8);

    expect(slices).toEqual([['agent-1', 'agent-2'], ['agent-3']]);
  });
});

describe('The load test failures', () => {
  it('names one kind of failure by one key, whatever message it names', () => {
    const failures = [
      new Error('message msg_3k9x2abcd1 was not found'),
      new Error('message msg_7q2b4zzzz8 was not found'),
    ];

    const keys = new Set(failures.map(describeFailure));

    expect([...keys]).toEqual(['Error: message msg_… was not found']);
  });
  it('replaces the numbers that make every failure unique', () => {
    const key = describeFailure(new TypeError('connect ECONNRESET 127.0.0.1:52311'));

    expect(key).toBe('TypeError: connect ECONNRESET #.#.#.#:#');
  });
});

describe('The load test retries', () => {
  it('counts one stored send and its replays under one key', () => {
    const outcomes = [
      { kind: 'ok' as const, value: { id: 'msg_a', replay: false }, text: '' },
      { kind: 'ok' as const, value: { id: 'msg_a', replay: true }, text: '' },
      { kind: 'refused' as const, code: 'idempotency_key_conflict' },
    ];

    const retry = summarizeRetry('agent-1-retry-0', outcomes);

    expect(retry).toEqual({
      key: 'agent-1-retry-0',
      stored: 1,
      replays: 1,
      ids: ['msg_a'],
      errors: { idempotency_key_conflict: 1 },
    });
  });
  it('counts refusals by code and transport failures by reason', () => {
    const outcomes = [
      { kind: 'refused' as const, code: 'recipient_removed' },
      { kind: 'failed' as const, reason: 'TypeError: ECONNREFUSED' },
      { kind: 'ok' as const, value: {}, text: '' },
    ];

    const counts = countOutcomes(outcomes);

    expect(counts).toEqual({ recipient_removed: 1, 'transport:TypeError: ECONNREFUSED': 1 });
  });
});
