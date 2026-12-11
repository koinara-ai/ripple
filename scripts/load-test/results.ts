import type { RunSettings } from './plans';
import type { AgentPlan, Batches, CallSample, Era, RetryKey, WorkerReport } from './protocol';
import {
  type DaemonSample,
  type LoadWindow,
  type ResourceSummary,
  summarizeResources,
} from './resources';
import { addCounts, reconcile, type Summary, summarize } from './stats';

// What a run measured: the client processes' reports merged, and the store judged for messages not
// delivered or delivered twice once the daemon has let it go.

export type StoreCheck = {
  messages: number;
  byState: Record<string, number>;
  // Sent and never returned to the recipient, by what the store holds: still unread, read or
  // acknowledged without reaching the client, or missing, a receipt given with no row: lost.
  notDelivered: { unread: string[]; readNotReturned: string[]; missing: string[] };
  // Messages to agents whose client process sent no report: their deliveries are unknown.
  toUnreportedAgents: number;
  recipientOf: Record<string, string>;
  duplicated: string[];
  duplicateIdempotencyKeys: number;
};

export type RunResult = {
  label: string;
  scenario: string;
  agents: number;
  rate: number;
  durationSeconds: number;
  bodySize: number;
  workers: number;
  eras: Record<Era, number>;
  listen: boolean;
  sessions: number;
  history: number;
  fileDescriptorLimit: number | undefined;
  fileDescriptorSoftLimit: number | undefined;
  loadSeconds: number;
  throughput: Record<string, number>;
  latency: Record<string, Summary>;
  delivery: Summary;
  answerRoundTrip: Summary;
  connect: Summary;
  errors: Record<string, number>;
  connectFailures: Record<string, number>;
  stuckWaits: number;
  batches: Batches;
  resources: ResourceSummary;
  stop: { exitCode: number; milliseconds: number; killed: boolean };
  store: StoreCheck;
  generatorCpuPercent: number;
  retries: { keys: number; storedOnce: number; storedTwiceOrMore: number; oneIdPerKey: number };
  notes: string[];
  scenarioFigures: Record<string, unknown>;
};

export type Merged = {
  calls: Record<string, CallSample[]>;
  errors: Record<string, number>;
  delivery: number[];
  answerRoundTrip: number[];
  sent: string[];
  delivered: string[];
  connect: number[];
  stuckWaits: number;
  cpuMilliseconds: number;
  retries: RetryKey[];
  batches: Batches;
};

export const mergeReports = (reports: WorkerReport[]): Merged => {
  const merged: Merged = {
    calls: {},
    errors: {},
    delivery: [],
    answerRoundTrip: [],
    sent: [],
    delivered: [],
    connect: [],
    stuckWaits: 0,
    cpuMilliseconds: 0,
    retries: [],
    batches: {
      maxCharacters: 0,
      maxMessages: 0,
      overBudget: 0,
      emptyWithUnread: 0,
      unreadLeftMax: 0,
    },
  };
  for (const report of reports) {
    for (const [tool, samples] of Object.entries(report.calls)) {
      merged.calls[tool] = (merged.calls[tool] ?? []).concat(samples);
    }
    merged.errors = addCounts(merged.errors, report.errors);
    // concat, not push(...): a spread of a soak's ids passes the most arguments a call takes.
    merged.delivery = merged.delivery.concat(report.delivery);
    merged.answerRoundTrip = merged.answerRoundTrip.concat(report.answerRoundTrip);
    merged.sent = merged.sent.concat(report.sent);
    merged.delivered = merged.delivered.concat(report.delivered);
    merged.connect = merged.connect.concat(report.connectMilliseconds);
    merged.stuckWaits += report.stuckWaits;
    merged.cpuMilliseconds += report.cpuMilliseconds;
    merged.retries = merged.retries.concat(report.retries);
    merged.batches = {
      maxCharacters: Math.max(merged.batches.maxCharacters, report.batches.maxCharacters),
      maxMessages: Math.max(merged.batches.maxMessages, report.batches.maxMessages),
      overBudget: merged.batches.overBudget + report.batches.overBudget,
      emptyWithUnread: merged.batches.emptyWithUnread + report.batches.emptyWithUnread,
      unreadLeftMax: Math.max(merged.batches.unreadLeftMax, report.batches.unreadLeftMax),
    };
  }
  return merged;
};

// A message as the store holds it once the run is over.
export type StoredMessage = {
  id: string;
  state: string;
  sender: string;
  recipient: string;
  idempotencyKey: string | null;
};

// Every message sent and not returned to its recipient, by what the store says of it. Messages to
// agents whose client process sent no report are counted apart: their deliveries are unknown.
export const judgeStore = (
  stored: StoredMessage[],
  merged: Pick<Merged, 'sent' | 'delivered'>,
  unreportedAgents: Set<string>,
): StoreCheck => {
  const byId = new Map(stored.map((message) => [message.id, message]));
  const byState: Record<string, number> = {};
  const keys = new Map<string, number>();
  for (const message of stored) {
    byState[message.state] = (byState[message.state] ?? 0) + 1;
    if (message.idempotencyKey !== null) {
      const key = JSON.stringify([message.sender, message.idempotencyKey]);
      keys.set(key, (keys.get(key) ?? 0) + 1);
    }
  }
  const reconciled = reconcile(merged.sent, merged.delivered);
  const notDelivered = reconciled.notDelivered.filter(
    (id) => !unreportedAgents.has(byId.get(id)?.recipient ?? ''),
  );
  const recipientOf: Record<string, string> = {};
  for (const id of notDelivered) {
    recipientOf[id] = byId.get(id)?.recipient ?? '';
  }
  const stateOf = (id: string) => byId.get(id)?.state;
  return {
    messages: stored.length,
    byState,
    notDelivered: {
      unread: notDelivered.filter((id) => stateOf(id) === 'unread'),
      readNotReturned: notDelivered.filter(
        (id) => stateOf(id) === 'read' || stateOf(id) === 'acknowledged',
      ),
      missing: notDelivered.filter((id) => !byId.has(id)),
    },
    toUnreportedAgents: reconciled.notDelivered.length - notDelivered.length,
    recipientOf,
    duplicated: reconciled.duplicated,
    duplicateIdempotencyKeys: [...keys.values()].filter((count) => count > 1).length,
  };
};

export const summarizeRetries = (retries: RetryKey[]) => {
  const keys = new Map<string, RetryKey[]>();
  for (const retry of retries) {
    keys.set(retry.key, [...(keys.get(retry.key) ?? []), retry]);
  }
  const storedOf = (outcomes: RetryKey[]) =>
    outcomes.reduce((sum, outcome) => sum + outcome.stored, 0);
  return {
    keys: keys.size,
    storedOnce: [...keys.values()].filter((outcomes) => storedOf(outcomes) === 1).length,
    storedTwiceOrMore: [...keys.values()].filter((outcomes) => storedOf(outcomes) > 1).length,
    oneIdPerKey: [...keys.values()].filter(
      (outcomes) => new Set(outcomes.flatMap((outcome) => outcome.ids)).size === 1,
    ).length,
  };
};

// An agent whose client process was replaced has two plans, one per process: it counts once.
export const countEras = (agents: Pick<AgentPlan, 'name' | 'era'>[]) => {
  const eras = { modern: 0, legacy: 0 };
  for (const agent of new Map(agents.map((plan) => [plan.name, plan])).values()) {
    eras[agent.era] += 1;
  }
  return eras;
};

export type Measured = {
  settings: RunSettings;
  agents: AgentPlan[];
  workers: number;
  merged: Merged;
  store: StoreCheck;
  samples: DaemonSample[];
  stop: { exitCode: number; milliseconds: number; killed: boolean };
  loadWindow: LoadWindow;
  connectFailures: Record<string, number>;
  notes: string[];
  scenarioFigures: Record<string, unknown>;
};

export const composeResult = (measured: Measured): RunResult => {
  const { settings, merged, samples, loadWindow } = measured;
  const { options } = settings;
  const loadSeconds = Math.max(0.001, (loadWindow.ended - loadWindow.started) / 1000);
  // Only the calls completed during the load: not the reactions after it, the settle or the
  // waits the stop ended.
  const latency: Record<string, Summary> = {};
  const throughput: Record<string, number> = {};
  for (const [tool, calls] of Object.entries(merged.calls)) {
    const during = calls.filter(
      (call) => call.at >= loadWindow.started && call.at <= loadWindow.ended,
    );
    latency[tool] = summarize(during.map((call) => call.milliseconds));
    throughput[tool] = during.length / loadSeconds;
  }
  const wallSeconds =
    samples.length > 1 ? ((samples.at(-1)?.at ?? 0) - (samples[0]?.at ?? 0)) / 1000 : loadSeconds;
  return {
    label: settings.label,
    scenario: options.scenario,
    agents: settings.agents,
    rate: options.rate,
    durationSeconds: options.duration,
    bodySize: settings.bodySize,
    workers: measured.workers,
    eras: countEras(measured.agents),
    listen: options.listen,
    sessions: options.sessions,
    history: options.history,
    fileDescriptorLimit: options.fileDescriptorLimit,
    fileDescriptorSoftLimit: options.fileDescriptorSoftLimit,
    loadSeconds,
    throughput,
    latency,
    delivery: summarize(merged.delivery),
    answerRoundTrip: summarize(merged.answerRoundTrip),
    connect: summarize(merged.connect),
    errors: merged.errors,
    connectFailures: measured.connectFailures,
    stuckWaits: merged.stuckWaits,
    batches: merged.batches,
    resources: summarizeResources(samples, loadWindow),
    stop: measured.stop,
    store: measured.store,
    generatorCpuPercent: (merged.cpuMilliseconds / 1000 / Math.max(1, wallSeconds)) * 100,
    retries: summarizeRetries(merged.retries),
    notes: measured.notes,
    scenarioFigures: measured.scenarioFigures,
  };
};
