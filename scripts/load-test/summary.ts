import { cpus, release, totalmem, type } from 'node:os';
import { daemonGraceMilliseconds } from './children';
import type { RunResult } from './results';
import type { Summary } from './stats';

// The Markdown that a load-test invocation prints and writes beside its JSON results.

export const describeEnvironment = (rippleVersion: string) => ({
  os: `${type()} ${release()}`,
  cpu: `${cpus()[0]?.model ?? 'unknown'}, ${cpus().length} cores`,
  memory: `${Math.round(totalmem() / 1024 ** 3)} GiB`,
  bun: Bun.version,
  ripple: rippleVersion,
});

const milliseconds = (value: number) =>
  Number.isNaN(value) ? '–' : value >= 100 ? value.toFixed(0) : value.toFixed(1);

const latencyCells = (summary: Summary | undefined) =>
  summary === undefined || summary.count === 0
    ? '– | – | –'
    : `${milliseconds(summary.p50)} | ${milliseconds(summary.p95)} | ${milliseconds(summary.p99)}`;

const sumOf = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, value) => sum + value, 0);

// Messages sent and never returned to their recipient. Those to agents whose client process sent
// no report are shown apart, since nobody knows whether they were delivered.
const notDeliveredCell = (result: RunResult) => {
  const { unread, readNotReturned, missing } = result.store.notDelivered;
  const notDelivered = unread.length + readNotReturned.length + missing.length;
  const unknown = result.store.toUnreportedAgents;
  return unknown === 0 ? `${notDelivered}` : `${notDelivered} (+${unknown} unknown)`;
};

export const summaryColumns = [
  'Run',
  'Agents',
  'Body',
  'send/s',
  'reply/s',
  'ack/s',
  'delivery p50',
  'delivery p95',
  'delivery p99',
  'send p50',
  'send p95',
  'send p99',
  'RSS MB',
  'CPU %',
  'FDs',
  'WAL MB',
  'Errors',
  'Not delivered',
  'Dup',
  'Stuck',
] as const;

export const renderRow = (result: RunResult) =>
  [
    result.label,
    result.agents,
    result.bodySize,
    (result.throughput.send ?? 0).toFixed(1),
    (result.throughput.reply ?? 0).toFixed(1),
    (result.throughput.acknowledge ?? 0).toFixed(1),
    latencyCells(result.delivery),
    latencyCells(result.latency.send),
    result.resources.rssPeakMegabytes.toFixed(0),
    result.resources.cpuAveragePercent?.toFixed(0) ?? '–',
    result.resources.fileDescriptorsPeak ?? '–',
    result.resources.walPeakMegabytes.toFixed(1),
    sumOf(result.errors),
    notDeliveredCell(result),
    result.store.duplicated.length,
    result.stuckWaits,
  ].join(' | ');

export const renderSummary = (results: RunResult[], rippleVersion: string) => {
  const context = describeEnvironment(rippleVersion);
  return [
    '# Load test results',
    '',
    ...Object.entries(context).map(([name, value]) => `- ${name}: ${value}`),
    '',
    `| ${summaryColumns.join(' | ')} |`,
    `| --- |${' ---: |'.repeat(summaryColumns.length - 1)}`,
    ...results.map((result) => `| ${renderRow(result)} |`),
    '',
    ...results.flatMap((result) => {
      const lines = [
        ...Object.entries(result.errors).map(([key, value]) => `- error \`${key}\`: ${value}`),
        ...Object.entries(result.connectFailures).map(
          ([key, value]) => `- connect failed \`${key}\`: ${value}`,
        ),
        ...(result.stop.killed
          ? [
              `- stop: the daemon did not end within ${daemonGraceMilliseconds / 1000} s of SIGTERM and was killed (exit ${result.stop.exitCode})`,
            ]
          : []),
        ...result.notes.map((note) => `- ${note}`),
      ];
      return lines.length === 0 ? [] : [`## ${result.label}`, '', ...lines, ''];
    }),
  ].join('\n');
};
