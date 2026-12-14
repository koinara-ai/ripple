import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';
import type { CountNews } from '@/wake/infrastructure/CountNews';
import { NewsPointer } from '@/wake/infrastructure/NewsPointer';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';
import {
  type OpenCodeClient,
  type OpenCodeService,
  OpenCodeSessionNotFound,
} from './OpenCodeClient';
import type { OpenCodeHints } from './OpenCodeHints';

type Pending = { agent: AgentName; session: string };

// What one check of an agent ended with.
type Outcome =
  | 'posted'
  | 'no news'
  | 'deferred'
  | 'failed'
  | 'failed after idle'
  | 'left'
  | 'closed';

// A check in flight, and what arrived during it: news, or an event of its session (a turn end or a
// subscription).
type Flight = { agent: AgentName; done: Promise<void>; news: boolean; event: boolean };

export type OpenCodeNotifierOptions = {
  log?: (line: string) => void;
  // Why a wake posted nothing: silent unless the daemon wires a sink, as Herdr's does.
  debug?: (line: string) => void;
  // Runs a step after a wait, and returns how to cancel it.
  schedule?: (step: () => void, waitMs: number) => () => void;
  // The time in milliseconds, to tell how long a stream stayed up.
  now?: () => number;
};

// The wait before the stream is opened again: it doubles up to its cap while the stream keeps
// ending, and starts again from the first once a stream has stayed up for the cap.
const firstReopenMs = 1_000;
const maxReopenMs = 30_000;

const scheduleWithTimer = (step: () => void, waitMs: number) => {
  const timer = setTimeout(step, waitMs);
  return () => clearTimeout(timer);
};

// Wakes an idle agent whose session runs on the shared OpenCode service by queueing a pointer to
// its news as a user message (ADR 0037). Delivery runs in the background and a failure is only
// logged (ADR 0009).
//
// Invariant: at most one check per agent is in flight. An agent stays pending until a check finds
// its session idle and unblocked (it then posts, or finds no news, and leaves) or its hint leaves
// that session; a check that defers keeps it pending, and so does one that fails before it finds
// the session idle, which also ends the stream so that its next subscription checks the agent
// again. A check that finds the session deleted drops the agent, and leaves the stream as it is.
// An event of its session that arrives during its check runs it once more if that check
// deferred or failed, and is covered by the pointer otherwise; news that arrives during it runs it
// once more whatever it found.
export class OpenCodeNotifier implements WakeRoute {
  private readonly pending = new Map<string, Pending>();
  private readonly flights = new Map<string, Flight>();
  // The last failure logged for each agent, so a service that stays unreachable fills no log.
  private readonly lastFailure = new Map<string, string>();
  private readonly log: (line: string) => void;
  private readonly debug: (line: string) => void;
  private readonly schedule: (step: () => void, waitMs: number) => () => void;
  private readonly now: () => number;
  // How to unwatch the one event stream, open only while some agent is pending.
  private unwatch: (() => void) | undefined;
  private cancelReopen: () => void = () => {};
  // While a reopen is scheduled, only that step opens the stream, so no check loops past the wait.
  private reopenScheduled = false;
  // When the stream last subscribed, if it is up.
  private subscribedAt: number | undefined;
  private reopenDelayMs = firstReopenMs;
  private closed = false;

  constructor(
    private readonly hints: OpenCodeHints,
    private readonly client: OpenCodeClient,
    private readonly countNews: CountNews,
    options: OpenCodeNotifierOptions = {},
  ) {
    this.log = options.log ?? logLine;
    this.debug = options.debug ?? (() => {});
    this.schedule = options.schedule ?? scheduleWithTimer;
    this.now = options.now ?? (() => performance.now());
  }

  reaches(agent: AgentName): boolean {
    return this.hints.sessionFor(agent.value).isSome();
  }

  notify(agent: AgentName): void {
    void this.deliver(agent);
  }

  // Only tool calls carry the session, so other requests leave the hint as it is.
  recordHint(_agentName: string, _headers: Headers): void {}

  // A check in flight finds no session for it and drops it, as for an agent that left its session.
  forget(agent: AgentName): void {
    this.hints.forget(agent.value);
  }

  recordToolCall(agentName: string, meta: Readonly<Record<string, unknown>>): void {
    this.hints.record(agentName, meta);
  }

  // Ends the stream and every call in flight, as the client closes them all: after it, nothing is
  // counted, posted or logged (ADR 0013).
  close(): void {
    this.closed = true;
    this.cancelScheduledReopen();
    this.unwatch?.();
    this.unwatch = undefined;
    this.client.close();
  }

  async deliver(agent: AgentName): Promise<void> {
    await this.check(agent, 'news');
    this.closeStreamWhenIdle();
  }

  private check(agent: AgentName, arrival: 'news' | 'event'): Promise<void> {
    const inFlight = this.flights.get(agent.value);
    if (inFlight !== undefined) {
      inFlight[arrival] = true;
      return inFlight.done;
    }
    // Stryker disable next-line BooleanLiteral: the loop resets both marks before it reads them
    const flight: Flight = { agent, done: Promise.resolve(), news: false, event: false };
    this.flights.set(agent.value, flight);
    flight.done = this.fly(agent, flight);
    return flight.done;
  }

  private async fly(agent: AgentName, flight: Flight): Promise<void> {
    let again = true;
    while (again && !this.closed) {
      flight.news = false;
      flight.event = false;
      const outcome = await this.attempt(agent);
      again = flight.news || (flight.event && (outcome === 'deferred' || outcome === 'failed'));
      if (outcome === 'failed' && !again && this.pending.has(agent.value)) {
        this.restartStream();
      }
    }
    // Gone before the flight settles, so news in between starts a check of its own.
    this.flights.delete(agent.value);
  }

  private async attempt(agent: AgentName): Promise<Outcome> {
    const session = this.hints.sessionFor(agent.value);
    if (session.isNone()) {
      this.pending.delete(agent.value);
      // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
      return 'left';
    }
    try {
      const outcome = await this.wake(agent, session.getOrThrow());
      if (outcome !== 'failed after idle') {
        this.lastFailure.delete(agent.value);
      }
      return outcome;
    } catch (error) {
      this.logFailure(agent, error);
      if (error instanceof OpenCodeSessionNotFound) {
        // A deleted session is one the agent left: no later check of it can succeed.
        this.pending.delete(agent.value);
        // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
        return 'left';
      }
      return 'failed';
    }
  }

  private async wake(agent: AgentName, session: string): Promise<Outcome> {
    const service = await this.client.service();
    const busy = await this.busyWith(service, session);
    if (this.closed) {
      // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
      return 'closed';
    }
    if (busy.isSome()) {
      // A tool call that left the session while the check ran drops the agent, never marks it.
      if (
        this.hints.sessionFor(agent.value).fold(
          () => true,
          (current) => current !== session,
        )
      ) {
        this.pending.delete(agent.value);
        // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
        return 'left';
      }
      this.pending.set(agent.value, { agent, session });
      this.watch(service);
      this.explain(agent, `deferred: session ${session} ${busy.getOrThrow()}`);
      return 'deferred';
    }
    // Handled now, so the turn the pointer starts, and every event after it, finds nothing left to
    // post for it (ADR 0037).
    this.pending.delete(agent.value);
    try {
      return await this.post(agent, service, session);
    } catch (error) {
      // A post that timed out may have queued the pointer: the agent is not checked again for it.
      this.logFailure(agent, error);
      return 'failed after idle';
    }
  }

  private async post(
    agent: AgentName,
    service: OpenCodeService,
    session: string,
  ): Promise<Outcome> {
    // Read after every check and right before the post (ADR 0009 as amended by ADR 0037).
    const pointer = NewsPointer.textFor(agent, await this.countNews(agent));
    if (pointer.isNone()) {
      this.explain(agent, 'skipped: no unread news');
      // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
      return 'no news';
    }
    if (this.closed) {
      // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
      return 'closed';
    }
    // A rotation or a removal that committed while the counts were read forgot the session.
    if (
      this.hints.sessionFor(agent.value).fold(
        () => true,
        (current) => current !== session,
      )
    ) {
      this.explain(agent, `skipped: session ${session} was forgotten`);
      // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
      return 'left';
    }
    await this.client.prompt(service, session, pointer.getOrThrow());
    // Stryker disable next-line StringLiteral: only 'deferred', 'failed' and 'failed after idle' steer the flight loop
    return 'posted';
  }

  // Why the session cannot take a pointer now, or nothing when it is idle.
  private async busyWith(service: OpenCodeService, session: string): Promise<Maybe<string>> {
    if ((await this.client.activeSessions(service)).has(session)) {
      return Maybe.some('is running');
    }
    return (await this.client.waitsOnPerson(service, session))
      ? Maybe.some('waits on a person')
      : Maybe.none();
  }

  private watch(service: OpenCodeService): void {
    if (this.unwatch !== undefined || this.closed || this.reopenScheduled) {
      return;
    }
    this.unwatch = this.client.watch(service, {
      // A turn that ended before the subscription sends no event.
      onSubscribed: () => {
        this.subscribedAt = this.now();
        return this.checkAgain(() => true);
      },
      onTurnEnd: (session) => this.checkAgain((current) => current === session),
      onEnd: (_subscribed, cause) => {
        this.unwatch = undefined;
        this.streamEnded(cause);
      },
    });
  }

  // Every way a stream ends: while an agent is pending, it is opened again after a wait that
  // doubles up to its cap, and a stream that stayed up for the cap resets the wait. So a service
  // that restarts is found again, and a stream that keeps dropping, or a check that keeps failing,
  // never loops faster than the wait. The stream's own cause is logged once per pending agent.
  private streamEnded(cause?: string): void {
    // Stryker disable next-line ConditionalExpression: now() minus undefined is NaN, never past the cap
    if (this.subscribedAt !== undefined && this.now() - this.subscribedAt >= maxReopenMs) {
      this.reopenDelayMs = firstReopenMs;
    }
    this.subscribedAt = undefined;
    if (this.closed || this.pending.size === 0) {
      return;
    }
    if (cause !== undefined) {
      for (const { agent } of this.pending.values()) {
        this.logFailure(agent, new Error(cause));
      }
    }
    this.scheduleReopen();
  }

  // Ends the stream to open it again: a pending agent whose check failed is checked again at the
  // next subscription.
  private restartStream(): void {
    this.unwatch?.();
    this.unwatch = undefined;
    this.streamEnded();
  }

  private scheduleReopen(): void {
    if (this.closed) {
      return;
    }
    this.cancelScheduledReopen();
    const delay = this.reopenDelayMs;
    this.reopenDelayMs = Math.min(delay * 2, maxReopenMs);
    this.reopenScheduled = true;
    this.cancelReopen = this.schedule(() => {
      this.reopenScheduled = false;
      void this.reopen();
    }, delay);
  }

  private cancelScheduledReopen(): void {
    this.cancelReopen();
    this.reopenScheduled = false;
  }

  private async reopen(): Promise<void> {
    // No stream is up here: while this step was scheduled, watch() opened none.
    if (this.closed || this.pending.size === 0) {
      return;
    }
    try {
      this.watch(await this.client.service());
    } catch (error) {
      for (const { agent } of this.pending.values()) {
        this.logFailure(agent, error);
      }
      this.scheduleReopen();
    }
  }

  // Checks again, from the start, every agent pending on or checking a session the event concerns.
  // A pending agent whose latest tool call left its session is dropped: its news waits for its
  // next wait or next news.
  private async checkAgain(concerns: (session: string) => boolean): Promise<void> {
    const entries = [...this.pending.values()];
    const left = entries.filter((entry) => !this.stillIn(entry));
    for (const entry of left) {
      this.pending.delete(entry.agent.value);
      this.explain(entry.agent, 'dropped: it left its session');
    }
    const flights = [...this.flights.values()];
    // Stryker disable next-line MethodExpression: an agent both pending and in flight is marked once or twice, to the same effect
    const checking = flights.filter((flight) => !this.pending.has(flight.agent.value));
    const due = [
      ...entries.filter((entry) => this.stillIn(entry)).map((entry) => entry.agent),
      ...checking.map((flight) => flight.agent),
    ];
    // Stryker disable ArrowFunction,BooleanLiteral: a check of an agent with no hint ends at once, with no call
    const concerned = (agent: AgentName) =>
      this.hints.sessionFor(agent.value).fold(() => false, concerns);
    // Stryker restore ArrowFunction,BooleanLiteral
    await Promise.all(due.filter(concerned).map((agent) => this.check(agent, 'event')));
    this.closeStreamWhenIdle();
  }

  private stillIn(entry: Pending): boolean {
    const current = this.hints.sessionFor(entry.agent.value);
    return current.isSome() && current.getOrThrow() === entry.session;
  }

  private closeStreamWhenIdle(): void {
    if (this.pending.size === 0) {
      this.unwatch?.();
      this.unwatch = undefined;
      this.subscribedAt = undefined;
      this.cancelScheduledReopen();
      this.reopenDelayMs = firstReopenMs;
    }
  }

  private explain(agent: AgentName, reason: string): void {
    if (!this.closed) {
      this.debug(`opencode wake for ${agent.value} ${reason}`);
    }
  }

  private logFailure(agent: AgentName, error: unknown): void {
    const cause = error instanceof Error ? error.message : String(error);
    if (!this.closed && this.lastFailure.get(agent.value) !== cause) {
      this.lastFailure.set(agent.value, cause);
      this.log(`opencode wake for ${agent.value} failed: ${cause}`);
    }
  }
}
