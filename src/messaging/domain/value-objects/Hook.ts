import type { Trust } from '@/messaging/domain/entities/Message';
import { verdictOf } from '@/messaging/domain/services/hookVerdict';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { AgentPattern } from '@/messaging/domain/value-objects/AgentPattern';
import type { Body } from '@/messaging/domain/value-objects/Body';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import type { HookReport } from '@/messaging/domain/value-objects/HookReport';
import type { Kind, KindName } from '@/messaging/domain/value-objects/Kind';
import type { Rate, RatePrimitives } from '@/messaging/domain/value-objects/Rate';
import type { Reason } from '@/messaging/domain/value-objects/Reason';
import { Maybe } from '@/shared/domain/Maybe';

export const gatePoints = ['send', 'deliver'] as const;
export const auditPoints = [
  'sent',
  'refused',
  'held',
  'released',
  'rejected',
  'read',
  'acknowledged',
] as const;
export type GatePoint = (typeof gatePoints)[number];
export type AuditPoint = (typeof auditPoints)[number];
export type HookPoint = GatePoint | AuditPoint;

export type Failure = 'closed' | 'open';

const isGatePoint = (point: HookPoint): point is GatePoint =>
  gatePoints.some((gate) => gate === point);

// What a hook does once its filters match: a built-in decision, with an optional rate, or a
// command to run (ADR 0025).
export type Action =
  | { decide: 'accept'; rate: Maybe<Rate> }
  | { decide: 'refuse' | 'hold'; reason: Reason; rate: Maybe<Rate> }
  | { run: readonly string[]; timeoutMs: number; onFailure: Failure };

export type Filters = { from: Maybe<AgentPattern>; to: Maybe<AgentPattern>; kind: Maybe<Kind> };

// One message as the filters see it: hooks run once per message, with its own recipient.
export type HookSubject = { from: AgentName; to: AgentName; kind: Kind };

// What one hook decides for a message. A command hook's allow may carry a rewritten body and, at
// deliver, the trust mark; a command hook that failed carries its cause and its on_failure, which
// the fold follows (ADR 0025).
export type Verdict =
  | { decision: 'allow'; body?: Body; trust?: Trust }
  | { decision: 'accept' }
  | { decision: 'refuse' | 'hold'; reason: Reason }
  | { decision: 'fail'; cause: string; onFailure: Failure };

export type HookDefinition = {
  name: HookName;
  point: HookPoint;
  filters: Filters;
  action: Action;
  tellSender: boolean;
  isDefault: boolean;
};

export type HookPrimitives = {
  name: string;
  on: HookPoint;
  from?: string;
  to?: string;
  kind?: KindName;
  decide?: 'accept' | 'refuse' | 'hold';
  reason?: string;
  rate?: RatePrimitives;
  run?: readonly string[];
  timeoutMs?: number;
  onFailure?: Failure;
  tellSender: boolean;
  isDefault: boolean;
};

// Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
const absent = () => ({});

// A check the operator declares, run at one hook point on each message it matches (ADR 0025).
export class Hook {
  private constructor(
    readonly name: HookName,
    readonly point: HookPoint,
    private readonly filters: Filters,
    private readonly action: Action,
    readonly tellSender: boolean,
    private readonly isDefault: boolean,
  ) {}

  static create({ name, point, filters, action, tellSender, isDefault }: HookDefinition): Hook {
    return new Hook(name, point, filters, action, tellSender, isDefault);
  }

  matches({ from, to, kind }: HookSubject): boolean {
    return (
      this.filters.from.fold(
        () => true,
        (pattern) => pattern.matches(from),
      ) &&
      this.filters.to.fold(
        () => true,
        (pattern) => pattern.matches(to),
      ) &&
      this.filters.kind.fold(
        () => true,
        (filter) => filter.equals(kind),
      )
    );
  }

  rate(): Maybe<Rate> {
    return 'decide' in this.action ? this.action.rate : Maybe.none();
  }

  // What a command hook runs, for the command-hooks port; a built-in hook runs nothing.
  command(): Maybe<{ run: readonly string[]; timeoutMs: number }> {
    const { action } = this;
    return 'run' in action
      ? Maybe.some({ run: action.run, timeoutMs: action.timeoutMs })
      : Maybe.none();
  }

  // The verdict of a command hook at its gate, from what its run did (ADR 0025).
  judge(report: HookReport): Verdict {
    const { action, point } = this;
    if (!('run' in action) || !isGatePoint(point)) {
      throw new Error(`The hook ${this.name.value} is not a gate command hook.`);
    }
    return verdictOf(report, point, action.onFailure);
  }

  // The verdict of a built-in hook whose filters and rate match.
  verdict(): Verdict {
    const { action } = this;
    if (!('decide' in action)) {
      throw new Error(`The command hook ${this.name.value} decides by its report.`);
    }
    return action.decide === 'accept'
      ? { decision: 'accept' }
      : { decision: action.decide, reason: action.reason };
  }

  toPrimitives(): HookPrimitives {
    const { filters, action } = this;
    return {
      name: this.name.value,
      on: this.point,
      ...filters.from.fold(absent, (from) => ({ from: from.toPrimitives() })),
      ...filters.to.fold(absent, (to) => ({ to: to.toPrimitives() })),
      ...filters.kind.fold(absent, (kind) => ({ kind: kind.toPrimitives() })),
      ...('decide' in action
        ? {
            decide: action.decide,
            ...('reason' in action ? { reason: action.reason.toPrimitives() } : {}),
            ...action.rate.fold(absent, (rate) => ({ rate: rate.toPrimitives() })),
          }
        : {
            run: action.run,
            timeoutMs: action.timeoutMs,
            // An audit hook fails without changing anything, so it has no on_failure (ADR 0025).
            ...(isGatePoint(this.point) ? { onFailure: action.onFailure } : {}),
          }),
      tellSender: this.tellSender,
      isDefault: this.isDefault,
    };
  }
}
