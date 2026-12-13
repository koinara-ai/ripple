import { AgentPattern } from '@/messaging/domain/value-objects/AgentPattern';
import {
  type Action,
  type AuditPoint,
  auditPoints,
  type GatePoint,
  gatePoints,
  Hook,
  type HookPoint,
} from '@/messaging/domain/value-objects/Hook';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { Kind, kindNames } from '@/messaging/domain/value-objects/Kind';
import { Rate } from '@/messaging/domain/value-objects/Rate';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { NonEmptyList } from '@/shared/domain/NonEmptyList';

// One `[[hook]]` table of `ripple.toml`, as plain values: what the file's schema lets through,
// typed, with the file's own key names. This domain, not the schema, judges every rule.
// A key the file leaves out may come as absent or as undefined.
export type HookTable = {
  name: string;
  on?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  kind?: string | undefined;
  run?: readonly string[] | undefined;
  decide?: string | undefined;
  reason?: string | undefined;
  rate?: { messages: number; seconds: number } | undefined;
  timeout_ms?: number | undefined;
  on_failure?: string | undefined;
  tell_sender?: boolean | undefined;
  off?: boolean | undefined;
};

export type HookSetCreation = { hookSet: HookSet } | { refusals: NonEmptyList<DomainError> };

type Fault = { hook: number; key: string; message: string };

const loopGuardName = HookName.parse('loop-guard').getOrThrow();
const defaultTimeoutMs = 5_000;
const gateTimeoutBudgetMs = 45_000;

const loopGuard = Hook.create({
  name: loopGuardName,
  point: 'deliver',
  filters: { from: Maybe.none(), to: Maybe.none(), kind: Maybe.none() },
  action: {
    decide: 'hold',
    reason: Reason.parse(
      'These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.',
    ).getOrThrow(),
    rate: Rate.parse({ messages: 60, seconds: 600 }),
  },
  tellSender: true,
  isDefault: true,
});
const defaultHooks = [loopGuard];

const isOneOf = <Value extends string>(
  values: readonly Value[],
  text: string | undefined,
): text is Value => values.some((value) => value === text);

const isGate = (point: string | undefined): point is GatePoint => isOneOf(gatePoints, point);

const isAuditPoint = (point: string | undefined): point is AuditPoint =>
  isOneOf(auditPoints, point);

const isTimeout = (value: number) => Number.isInteger(value) && value >= 1 && value <= 30_000;

const decisions = ['accept', 'refuse', 'hold'];

const needsReason = (decide: string | undefined) => decide === 'refuse' || decide === 'hold';

const nameFault = ({ name }: HookTable) =>
  HookName.parse(name).isSome()
    ? []
    : [
        `name "${name}" is not a valid hook name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".`,
      ];

const onFault = ({ on }: HookTable) => {
  if (on === undefined) {
    return ['on is missing: name the hook point, send, deliver or an audit point.'];
  }
  return isGate(on) || isAuditPoint(on)
    ? []
    : [`on must be send, deliver, or an audit point: ${auditPoints.join(', ')}.`];
};

const runFault = ({ run, decide }: HookTable) =>
  run !== undefined && decide !== undefined
    ? ['run cannot go with decide: a hook runs a command or decides itself, not both.']
    : [];

const decideFault = ({ on, run, decide }: HookTable) => {
  if (decide === undefined) {
    return run === undefined
      ? ['decide is missing: give run, a program to run, or decide, accept, refuse or hold.']
      : [];
  }
  if (!isOneOf(decisions, decide)) {
    return ['decide must be accept, refuse or hold.'];
  }
  if (isAuditPoint(on)) {
    return ['decide is for gates only: an audit hook runs a command.'];
  }
  return decide === 'hold' && on === 'send'
    ? ['decide cannot be hold on send: refuse instead.']
    : [];
};

// An unknown decision is refused under decide alone.
const reasonFault = ({ decide, reason }: HookTable) => {
  if (decide !== undefined && !isOneOf(decisions, decide)) {
    return [];
  }
  if (!needsReason(decide)) {
    return reason === undefined ? [] : ['reason goes only with decide = "refuse" or "hold".'];
  }
  return reason !== undefined && Reason.parse(reason).isSome()
    ? []
    : ['reason is missing or empty: say why the hook refuses or holds.'];
};

const tellSenderFault = ({ on, tell_sender }: HookTable) =>
  tell_sender !== undefined && isAuditPoint(on) ? ['tell_sender is for gates only.'] : [];

const onFailureFault = ({ on, run, on_failure }: HookTable) => {
  if (on_failure === undefined) {
    return [];
  }
  if (run === undefined || isAuditPoint(on)) {
    return ['on_failure goes only with run, on a gate.'];
  }
  return isOneOf(['closed', 'open'], on_failure) ? [] : ['on_failure must be closed or open.'];
};

const timeoutFault = ({ run, timeout_ms }: HookTable) => {
  if (timeout_ms === undefined) {
    return [];
  }
  if (run === undefined) {
    return ['timeout_ms goes only with run.'];
  }
  return isTimeout(timeout_ms) ? [] : ['timeout_ms must be a whole number from 1 to 30000.'];
};

const rateFault = ({ decide, rate }: HookTable) => {
  if (rate === undefined) {
    return [];
  }
  if (decide === undefined) {
    return ['rate goes only with decide.'];
  }
  return Rate.parse(rate).isSome()
    ? []
    : ['rate must hold whole numbers: messages from 1 to 10000, seconds from 1 to 86400.'];
};

const patternFault = (key: 'from' | 'to') => (table: HookTable) => {
  const pattern = table[key];
  return pattern === undefined || AgentPattern.parse(pattern).isSome()
    ? []
    : [`${key} must be an agent name, with a trailing * allowed: "${pattern}" is not.`];
};

const kindFault = ({ kind }: HookTable) =>
  kind === undefined || isOneOf(kindNames, kind)
    ? []
    : ['kind must be note, question, answer or result.'];

const keyChecks: [string, (table: HookTable) => string[]][] = [
  ['name', nameFault],
  ['on', onFault],
  ['from', patternFault('from')],
  ['to', patternFault('to')],
  ['kind', kindFault],
  ['run', runFault],
  ['decide', decideFault],
  ['reason', reasonFault],
  ['rate', rateFault],
  ['timeout_ms', timeoutFault],
  ['on_failure', onFailureFault],
  ['tell_sender', tellSenderFault],
];

// `off` turns a default hook off, and says nothing else (ADR 0025).
const offFaults = ({ off, ...table }: HookTable): string[] => {
  if (off !== true) {
    return ['off takes only true.'];
  }
  if (Object.entries(table).some(([key, value]) => key !== 'name' && value !== undefined)) {
    return ['off goes alone with the name of a default hook.'];
  }
  // Stryker disable next-line MethodExpression: loop-guard is the only default hook, so some and every agree
  return defaultHooks.some((hook) => hook.name.value === table.name)
    ? []
    : [
        // Stryker disable next-line StringLiteral: one default hook, so the separator never shows
        `off names no default hook: the default hooks are ${defaultHooks.map((hook) => hook.name.value).join(', ')}.`,
      ];
};

const faultsOf = (table: HookTable, hook: number): Fault[] => {
  const located = (key: string) => (message: string) => ({
    hook,
    key,
    message: `hook[${hook}].${message}`,
  });
  if (table.off !== undefined) {
    return [...nameFault(table).map(located('name')), ...offFaults(table).map(located('off'))];
  }
  return keyChecks.flatMap(([key, check]) => check(table).map(located(key)));
};

const repeatedNameFaults = (tables: readonly HookTable[]): Fault[] =>
  tables.flatMap(({ name }, hook) => {
    const first = tables.findIndex((table) => table.name === name);
    return first < hook
      ? [
          {
            hook,
            key: 'name',
            message: `hook[${hook}].name "${name}" is already the name of hook[${first}].`,
          },
        ]
      : [];
  });

// A timeout out of range is refused on its own, and counts here as the default.
const timeoutOf = ({ timeout_ms }: HookTable) =>
  // Stryker disable next-line ConditionalExpression: isTimeout is false on undefined too
  timeout_ms !== undefined && isTimeout(timeout_ms) ? timeout_ms : defaultTimeoutMs;

// Both gates run inside the sender's tool call, which Claude Code cuts at 60 s (ADR 0025).
const timeoutBudgetFaults = (tables: readonly HookTable[]): Fault[] => {
  const sums = tables.map((table) =>
    isGate(table.on) && table.run !== undefined ? timeoutOf(table) : 0,
  );
  const hook = sums.findIndex(
    (_, position) =>
      sums.slice(0, position + 1).reduce((sum, timeout) => sum + timeout, 0) > gateTimeoutBudgetMs,
  );
  // Stryker disable next-line EqualityOperator: the first hook alone never passes the budget: 30000 at most, an invalid one counts 5000
  return hook < 0
    ? []
    : [
        {
          hook,
          key: 'timeout_ms',
          message: `hook[${hook}].timeout_ms takes the gate command hooks past ${gateTimeoutBudgetMs} ms in all.`,
        },
      ];
};

const actionOf = ({ run, decide, reason, rate, timeout_ms, on_failure }: HookTable): Action => {
  if (run !== undefined) {
    return {
      run,
      timeoutMs: timeout_ms ?? defaultTimeoutMs,
      onFailure: on_failure === 'open' ? 'open' : 'closed',
    };
  }
  const parsedRate = Maybe.fromNullable(rate).map((value) => Rate.parse(value).getOrThrow());
  return decide === 'refuse' || decide === 'hold'
    ? // Stryker disable next-line StringLiteral: a refuse or hold hook has its reason once checked, so the fallback never runs
      { decide, reason: Reason.parse(reason ?? '').getOrThrow(), rate: parsedRate }
    : { decide: 'accept', rate: parsedRate };
};

const pointOf = (on: string | undefined): HookPoint => {
  // Stryker disable next-line ConditionalExpression: on is checked before any hook is built
  if (isGate(on) || isAuditPoint(on)) {
    return on;
  }
  // Stryker disable next-line all: unreachable once on is checked
  throw new Error('A hook point is checked before its hook is built.');
};

const hookOf = (table: HookTable): Hook => {
  const point = pointOf(table.on);
  const pattern = (text: string | undefined) =>
    Maybe.fromNullable(text).map((value) => AgentPattern.parse(value).getOrThrow());
  return Hook.create({
    name: HookName.parse(table.name).getOrThrow(),
    point,
    filters: {
      from: pattern(table.from),
      to: pattern(table.to),
      kind: Maybe.fromNullable(table.kind).map(Kind.create),
    },
    action: actionOf(table),
    tellSender:
      isGate(point) &&
      (table.tell_sender ?? (point === 'send' || table.name === loopGuardName.value)),
    isDefault: false,
  });
};

// The hooks a daemon runs: the file's, in file order, and the default hooks it does not turn
// off or replace. A file hook named after a default hook replaces it at its own place; the
// others go first, so `loop-guard` holds a loop before any other `deliver` hook runs (ADR 0025).
export class HookSet {
  private constructor(private readonly hooks: readonly Hook[]) {}

  static create(tables: readonly HookTable[]): HookSetCreation {
    const [first, ...others] = [
      ...tables.flatMap(faultsOf),
      ...repeatedNameFaults(tables),
      ...timeoutBudgetFaults(tables),
    ].toSorted((one, other) => one.hook - other.hook);
    if (first !== undefined) {
      const refusalOf = ({ hook, key, message }: Fault) =>
        DomainError.createValidation('invalid_argument', message, { hook, key });
      return { refusals: [refusalOf(first), ...others.map(refusalOf)] };
    }
    const named = new Set(tables.map((table) => table.name));
    return {
      hookSet: new HookSet([
        ...defaultHooks.filter((hook) => !named.has(hook.name.value)),
        ...tables.filter((table) => table.off === undefined).map(hookOf),
      ]),
    };
  }

  // The hooks of one gate, in the order they run.
  chainOf(gate: GatePoint): Hook[] {
    return this.hooks.filter((hook) => hook.point === gate);
  }

  // The audit hooks, in file order, whatever their audit point (ADR 0025).
  auditHooks(): Hook[] {
    return this.hooks.filter((hook) => isAuditPoint(hook.point));
  }
}
