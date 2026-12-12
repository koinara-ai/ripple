import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import {
  type CallOutcome,
  cancelledByItsSignal,
  FanOutRounds,
  type FinishedRound,
  idsIn,
  isStuckWait,
  nextWait,
  QuestionClock,
  reactionsTo,
  refusalCode,
  storedSendIds,
} from './agent-rules';
import {
  type AgentPlan,
  type Command,
  type Era,
  loadBody,
  now,
  type RetryKey,
  type SendKind,
  sentAtOf,
  type WorkerEvent,
} from './protocol';
import type { Recorder } from './recorder';

// One agent of the load test, as a real MCP SDK client of the daemon: its waiting sessions, its
// steady sends, its reactions to news, and the one-off operations the orchestrator orders.

type Message = { id: string; kind: string; from: string; reply_to?: string; body: string };

type News = { messages: Message[]; unread_left: number };

const otherEra = (era: Era): Era => (era === 'modern' ? 'legacy' : 'modern');

// A transport failure is named by its kind, without the numbers that make every one unique.
export const describeFailure = (error: unknown): string => {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text
    .replaceAll(/msg_[0-9a-z]+/g, 'msg_…')
    .replaceAll(/\d+/g, '#')
    .slice(0, 120);
};

const tookMessages = (outcome: CallOutcome) =>
  outcome.kind === 'ok' && (outcome.value as News).messages.length > 0;

export const countOutcomes = (outcomes: CallOutcome[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const outcome of outcomes) {
    const key =
      outcome.kind === 'refused'
        ? outcome.code
        : outcome.kind === 'failed'
          ? `transport:${outcome.reason}`
          : outcome.kind;
    if (key !== 'ok') {
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
};

const connectClient = async (url: string, token: string, era: Era) => {
  const client = new Client(
    { name: 'ripple-load-test', version: '0.0.0' },
    era === 'modern'
      ? { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      : { supportedProtocolVersions: ['2025-06-18'] },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      fetch: fetchDirectly,
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
};

export class LoadAgent {
  private readonly sessions: Client[] = [];
  private waiting = false;
  private sending = false;
  private reacting = false;
  private ending = false;
  private dead = false;
  private cancelWindow: [number, number] | undefined;
  private reactions: Promise<unknown>[] = [];
  private sendLoop: Promise<void> = Promise.resolve();
  private sendStopped = Promise.withResolvers<void>();
  private waitLoops: Promise<void>[] = [];
  private readonly questions = new QuestionClock();
  private readonly rounds = new FanOutRounds();
  private kindTurn = 0;

  constructor(
    private readonly plan: AgentPlan,
    private readonly url: string,
    private readonly recorder: Recorder,
    private readonly emit: (event: WorkerEvent) => void,
  ) {}

  name(): string {
    return this.plan.name;
  }

  // Every session of the agent waits in a loop of its own, the first in the agent's era and the
  // others alternating with the other era (ADR 0008: the first to commit takes the batch).
  async connectSessions() {
    for (let session = 0; session < this.plan.sessions; session += 1) {
      const era = session % 2 === 0 ? this.plan.era : otherEra(this.plan.era);
      this.sessions.push(await this.connect(era));
    }
  }

  private async connect(era: Era): Promise<Client> {
    const started = now();
    const client = await connectClient(this.url, this.plan.token, era);
    await client.listTools();
    if (this.plan.listen && era === 'modern') {
      await client.listen({ toolsListChanged: true });
    }
    this.recorder.recordConnect(now() - started);
    return client;
  }

  async call(
    tool: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeout?: number; client?: Client | undefined } = {},
  ): Promise<CallOutcome> {
    const client = options.client ?? this.sessions[0];
    if (client === undefined) {
      this.recorder.recordError(`${tool}:not connected`);
      return { kind: 'failed', reason: 'not connected' };
    }
    const started = now();
    try {
      const result = await client.callTool(
        { name: tool, arguments: args },
        {
          timeout: options.timeout ?? 120_000,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        },
      );
      const text = (result.content?.[0] as { text?: string } | undefined)?.text ?? '';
      if (result.isError) {
        const code = refusalCode(text);
        this.recorder.recordError(`${tool}:${code}`);
        return { kind: 'refused', code };
      }
      this.recorder.recordCall(tool, now() - started);
      const value = (result.structuredContent ?? {}) as Record<string, unknown>;
      return { kind: 'ok', value, text };
    } catch (error) {
      if (cancelledByItsSignal(error, options.signal)) {
        return { kind: 'aborted' };
      }
      const reason = describeFailure(error);
      this.recorder.recordError(`${tool}:transport:${reason}`);
      return { kind: 'failed', reason };
    }
  }

  startWaiting() {
    this.waiting = true;
    this.reacting = true;
    this.waitLoops = this.sessions.map((session) => this.runWaits(session));
  }

  startSending() {
    if (this.plan.rate > 0 && this.plan.targets.length > 0 && !this.sending) {
      this.sending = true;
      this.reacting = true;
      this.sendStopped = Promise.withResolvers<void>();
      this.sendLoop = this.runSends();
    }
  }

  async stopSending() {
    this.sending = false;
    this.reacting = false;
    this.sendStopped.resolve();
    await this.sendLoop;
    // Reactions already under way finish; none start once the agent is quiet.
    while (this.reactions.length > 0) {
      await Promise.allSettled(this.reactions);
    }
  }

  cancelWaitsWithin(window: [number, number]) {
    this.cancelWindow = window;
  }

  keepWaits() {
    this.cancelWindow = undefined;
  }

  // No wait starts after this; those in progress end with the daemon's stop.
  endWaits() {
    this.ending = true;
  }

  async settleWaits() {
    await Promise.all(this.waitLoops);
  }

  private async runSends() {
    const interval = 1000 / this.plan.rate;
    // Each agent starts at a random point of its interval, so the load is spread out.
    await this.pause(Math.random() * interval);
    while (this.sending && !this.dead) {
      const started = now();
      const kind = this.plan.kinds[this.kindTurn % this.plan.kinds.length] ?? 'note';
      this.kindTurn += 1;
      const to = this.plan.targets[Math.floor(Math.random() * this.plan.targets.length)] ?? '';
      await this.send(to, kind, this.plan.bodySize);
      // An exponential gap gives Poisson arrivals at the planned rate.
      const gap = -Math.log(1 - Math.random()) * interval;
      await this.pause(Math.max(0, gap - (now() - started)));
    }
  }

  // A pause between sends that ends at once when sending stops.
  private pause(milliseconds: number) {
    return Promise.race([Bun.sleep(milliseconds), this.sendStopped.promise]);
  }

  async send(to: string, kind: SendKind, bodySize: number): Promise<CallOutcome> {
    const sentAt = now();
    const outcome = await this.call('send', { to, kind, body: loadBody(sentAt, bodySize) });
    if (outcome.kind === 'ok') {
      const id = String(outcome.value.id);
      this.recorder.recordSent(id);
      if (kind === 'question') {
        this.questions.asked(id, sentAt);
      }
    }
    return outcome;
  }

  private async runWaits(session: Client) {
    await Bun.sleep(this.plan.waitDelaySeconds * 1000);
    let failures = 0;
    while (this.waiting && !this.ending && !this.dead) {
      const outcome = await this.takeNews(session);
      const next = nextWait(failures, outcome);
      failures = next.failures;
      if (next.givesUp) {
        this.dead = true;
        break;
      }
      await Bun.sleep(next.backOffMilliseconds);
    }
  }

  // Some batches come from `read`, which takes the same batch as a wait without blocking.
  private async takeNews(session: Client): Promise<CallOutcome> {
    if (Math.random() < this.plan.readShare) {
      const read = await this.call('read', {});
      this.recordNews(read, 'read');
      if (tookMessages(read)) {
        return read;
      }
    }
    const started = now();
    const outcome = await this.callWait(session);
    if (isStuckWait(now() - started, this.plan.waitTimeout)) {
      this.recorder.recordStuckWait();
    }
    this.recordNews(outcome, 'wait');
    return outcome;
  }

  private async callWait(session: Client): Promise<CallOutcome> {
    const controller = new AbortController();
    const window = this.cancelWindow;
    const timer =
      window === undefined
        ? undefined
        : setTimeout(() => controller.abort(), window[0] + Math.random() * (window[1] - window[0]));
    const outcome = await this.call(
      'wait',
      { timeout_seconds: this.plan.waitTimeout },
      {
        signal: controller.signal,
        timeout: (this.plan.waitTimeout + 60) * 1000,
        client: session,
      },
    );
    clearTimeout(timer);
    return outcome;
  }

  private recordNews(outcome: CallOutcome, from: 'wait' | 'read') {
    if (outcome.kind === 'ok') {
      this.take(outcome.value as News, outcome.text, from);
    } else if (from === 'wait') {
      this.recordWaitEnd(outcome);
    }
  }

  private recordWaitEnd(outcome: Exclude<CallOutcome, { kind: 'ok' }>) {
    const at = now();
    this.recorder.recordWaitEnd(
      outcome.kind === 'refused'
        ? { agent: this.plan.name, at, outcome: 'refused', code: outcome.code }
        : { agent: this.plan.name, at, outcome: outcome.kind },
    );
  }

  // What a wait or a read returned: deliveries and their latencies, the batch against its budget,
  // and the reactions it calls for.
  private take(news: News, text: string, from: 'wait' | 'read') {
    const arrived = now();
    const { messages } = news;
    this.recorder.recordBatchTaken(messages.length, news.unread_left, text.length);
    if (messages.length === 0) {
      if (from === 'wait' && !this.ending) {
        this.recorder.recordWaitEnd({ agent: this.plan.name, at: arrived, outcome: 'empty' });
      }
      return;
    }
    for (const message of messages) {
      this.recorder.recordDelivered(message.id);
      const sentAt = sentAtOf(message.body);
      if (sentAt !== undefined) {
        this.recorder.recordDelivery(arrived - sentAt);
      }
      this.noteReply(message, arrived);
    }
    this.react(messages);
  }

  private noteReply(message: Message, arrived: number) {
    const roundTrip = this.questions.answered(message, arrived);
    if (roundTrip !== undefined) {
      this.recorder.recordAnswerRoundTrip(roundTrip);
    }
    if (message.kind === 'result' && message.reply_to !== undefined) {
      this.emitFinished(this.rounds.result(message.reply_to, arrived));
    }
  }

  private emitFinished(finished: FinishedRound[]) {
    for (const round of finished) {
      this.emit({ type: 'round-done', ...round });
    }
  }

  private react(messages: Message[]) {
    const { replies, acknowledge } = reactionsTo(messages, this.plan, this.reacting);
    for (const reply of replies) {
      const message = messages.find((taken) => taken.id === reply.message);
      if (message !== undefined) {
        this.track(this.replyTo(message, reply.kind));
      }
    }
    if (acknowledge.length > 0) {
      this.track(this.call('acknowledge', { ids: acknowledge }));
    }
  }

  private async replyTo(message: Message, kind: 'answer' | 'result') {
    const outcome = await this.call('reply', {
      message: message.id,
      kind,
      body: loadBody(now(), this.plan.bodySize),
    });
    if (outcome.kind === 'ok') {
      this.recorder.recordSent(String(outcome.value.id));
    }
  }

  private track(work: Promise<unknown>) {
    this.reactions.push(work);
    void work.finally(() => {
      this.reactions = this.reactions.filter((pending) => pending !== work);
    });
  }

  // One note to each target at once: a coordinator handing out work (fan-out). The round is known
  // before the first send, so a result that comes back before the last send returns still counts.
  async burst(command: Extract<Command, { command: 'burst' }>) {
    const at = now();
    const counted = command.kind === 'note';
    if (counted) {
      this.rounds.start(command.round, at);
    }
    const ids: string[] = [];
    const outcomes = await Promise.all(
      command.to.map(async (to) => {
        const outcome = await this.send(to, command.kind, command.bodySize);
        if (outcome.kind === 'ok') {
          ids.push(String(outcome.value.id));
          this.rounds.sent(command.round, String(outcome.value.id));
        }
        return outcome;
      }),
    );
    const sendsDone = now();
    this.emit({
      type: 'burst-sent',
      round: command.round,
      ids,
      at,
      sendMilliseconds: sendsDone - at,
      errors: countOutcomes(outcomes),
    });
    if (counted) {
      this.emitFinished(this.rounds.sendsDone(command.round, sendsDone));
    }
  }

  // A fresh client checks for news without waiting: what a reconnecting agent finds.
  peek(): Promise<CallOutcome> {
    return this.call('wait', { timeout_seconds: 0 });
  }

  recordPeeked(outcome: CallOutcome) {
    for (const id of idsIn(outcome)) {
      this.recorder.recordDelivered(id);
    }
  }

  // Retries under contention: `copies` sends with one key at once, alternating the agent's own
  // session and a session of the other era.
  async retryStorm(command: Extract<Command, { command: 'retry-storm' }>) {
    const sessions = [...this.sessions, await this.connect(otherEra(this.plan.era))];
    for (let round = 0; round < command.rounds; round += 1) {
      const key = `${this.plan.name}-retry-${round}`;
      const to = this.plan.targets[round % this.plan.targets.length] ?? '';
      const body = `retry ${key}`;
      const conflicting = command.conflictEvery > 0 && round % command.conflictEvery === 0;
      const outcomes = await Promise.all(
        Array.from({ length: command.copies }, (_, copy) =>
          this.call(
            'send',
            {
              to,
              kind: 'note',
              body: conflicting && copy === command.copies - 1 ? `${body} changed` : body,
              idempotency_key: key,
            },
            { client: sessions[copy % sessions.length] },
          ),
        ),
      );
      const retry = summarizeRetry(key, outcomes);
      this.recorder.recordRetry(retry);
      for (const id of storedSendIds(outcomes)) {
        this.recorder.recordSent(id);
      }
    }
  }

  // Opens `total` extra subscriptions/listen streams on new 2026-era clients, as harnesses that
  // reconnect would, until the daemon refuses them.
  async listenFlood(total: number) {
    let opened = 0;
    let refused = 0;
    const errors: Record<string, number> = {};
    const batch = 50;
    for (let start = 0; start < total; start += batch) {
      const outcomes = await Promise.allSettled(
        Array.from({ length: Math.min(batch, total - start) }, () => this.openListen()),
      );
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled') {
          opened += 1;
        } else {
          refused += 1;
          const reason = describeFailure(outcome.reason);
          errors[reason] = (errors[reason] ?? 0) + 1;
        }
      }
    }
    this.emit({ type: 'listen-flooded', opened, refused, errors });
  }

  private async openListen() {
    const client = await connectClient(this.url, this.plan.token, 'modern');
    await client.listen({ toolsListChanged: true });
  }
}

export const summarizeRetry = (key: string, outcomes: CallOutcome[]): RetryKey => {
  const ids = new Set<string>();
  let stored = 0;
  let replays = 0;
  for (const outcome of outcomes) {
    if (outcome.kind === 'ok') {
      ids.add(String(outcome.value.id));
      stored += outcome.value.replay === true ? 0 : 1;
      replays += outcome.value.replay === true ? 1 : 0;
    }
  }
  return { key, stored, replays, ids: [...ids], errors: countOutcomes(outcomes) };
};
