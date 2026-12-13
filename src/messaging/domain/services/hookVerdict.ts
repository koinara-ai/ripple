import { Body } from '@/messaging/domain/value-objects/Body';
import type { Failure, GatePoint, Verdict } from '@/messaging/domain/value-objects/Hook';
import type {
  HookEnding,
  HookHappening,
  HookReport,
} from '@/messaging/domain/value-objects/HookReport';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

type Decision = 'allow' | 'refuse' | 'hold';
type Field = 'decision' | 'reason' | 'body' | 'trust';
type Judged = Exclude<Verdict, { decision: 'fail' } | { decision: 'accept' }> | { cause: string };

const fields: readonly string[] = ['decision', 'reason', 'body', 'trust'];
const decisions: readonly string[] = ['allow', 'refuse', 'hold'];
const decisionsAt: Record<GatePoint, readonly string[]> = {
  send: ['allow', 'refuse'],
  deliver: ['allow', 'refuse', 'hold'],
};
// JSON's own four: anything else around the object is not whitespace (ADR 0025).
const onlyJsonWhitespace = /^[ \t\n\r]*$/;
const noObject = { cause: 'printed no JSON object' };
const quoted = (text: string) => Reason.cleaned(text, 64);

// Turns what a command hook did into its verdict, in ADR 0025's fixed order ("Failure"): a start
// failure, a timeout or a passed cap first, then exit 2 as a refusal with stderr as its reason,
// then any other status or a signal, and on exit 0 the one JSON object it printed. Its checks run
// one category after another (a decision, unknown names, the decision the point allows, fields the
// decision takes, their values, the reason, the body), each over the fields in the object's order,
// and the first that fails names the cause. A field or decision the hook named is quoted cleaned
// and cut, since a cause reaches the operator's log and a hold's reason.
export const verdictOf = (report: HookReport, point: GatePoint, onFailure: Failure): Verdict => {
  const judged = verdictFromReport(report, point);
  return 'cause' in judged ? { decision: 'fail', cause: judged.cause, onFailure } : judged;
};

// An audit hook succeeds when it exits 0, whatever it prints; anything else fails, with the cause
// a gate hook's failure would name, exit 2 included (ADR 0025, "Delivery").
export const auditFailureOf = ({ happening }: HookReport): Maybe<string> => {
  if (happening.happened !== 'ended') {
    return Maybe.some(unendedCause(happening));
  }
  const { ending } = happening;
  if ('signal' in ending) {
    return Maybe.some(signalCause(ending.signal));
  }
  return ending.status === 0 ? Maybe.none() : Maybe.some(statusCause(ending.status));
};

const verdictFromReport = ({ happening }: HookReport, point: GatePoint): Judged =>
  happening.happened === 'ended'
    ? judgeEnding(happening, point)
    : { cause: unendedCause(happening) };

// A start failure, a timeout or a passed cap ends the report, whatever the process did next.
const unendedCause = (happening: Exclude<HookHappening, { happened: 'ended' }>): string => {
  if (happening.happened === 'not-started') {
    return 'could not start';
  }
  return happening.happened === 'timed-out'
    ? `timed out after ${happening.afterMs} ms`
    : 'printed more than 128 KiB';
};

const signalCause = (signal: string) => `was stopped by ${signal}`;

const statusCause = (status: number) => `exited with status ${status}`;

const judgeEnding = (
  { ending, stdout, stderr }: { ending: HookEnding; stdout: Uint8Array; stderr: string },
  point: GatePoint,
): Judged => {
  if ('signal' in ending) {
    return { cause: signalCause(ending.signal) };
  }
  if (ending.status === 2) {
    return reasoned('refuse', stderr);
  }
  if (ending.status !== 0) {
    return { cause: statusCause(ending.status) };
  }
  return judgeStdout(stdout, point);
};

const judgeStdout = (stdout: Uint8Array, point: GatePoint): Judged => {
  const text = decoded(stdout);
  if (text.isNone()) {
    return noObject;
  }
  if (onlyJsonWhitespace.test(text.getOrThrow())) {
    return { decision: 'allow' };
  }
  return parsedObject(text.getOrThrow()).fold(
    () => noObject,
    (answer) => judgeAnswer(answer, point),
  );
};

// Invalid UTF-8 is no JSON object; a byte order mark stays, so JSON refuses it.
const decoded = (bytes: Uint8Array): Maybe<string> => {
  try {
    return Maybe.some(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return Maybe.none();
  }
};

const parsedObject = (text: string): Maybe<Record<string, unknown>> => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? Maybe.some(parsed as Record<string, unknown>)
      : Maybe.none();
  } catch {
    return Maybe.none();
  }
};

const judgeAnswer = (answer: Record<string, unknown>, point: GatePoint): Judged => {
  const keys = Object.keys(answer);
  if (!keys.includes('decision')) {
    return { cause: 'answered no decision' };
  }
  const misnamed = firstCause(keys, (key) => misnamedCause(key, answer[key]));
  if (misnamed.isSome()) {
    return { cause: misnamed.getOrThrow() };
  }
  const decision = answer.decision as Decision;
  if (!decisionsAt[point].includes(decision)) {
    return { cause: `answered ${decision}, which ${point} does not allow` };
  }
  const misplaced = firstCause(keys, (key) =>
    isTakenBy(key as Field, decision, point)
      ? Maybe.none()
      : Maybe.some(`answered the field ${key}, which ${decision} at ${point} does not take`),
  );
  const mistyped = firstCause(keys, (key) =>
    takesValue(key as Field, answer[key])
      ? Maybe.none()
      : Maybe.some(`answered ${key} with a value it does not take`),
  );
  const wrong = misplaced.isSome() ? misplaced : mistyped;
  if (wrong.isSome()) {
    return { cause: wrong.getOrThrow() };
  }
  return decision === 'allow'
    ? allowed(answer)
    : reasoned(decision, (answer.reason as string | undefined) ?? '');
};

const firstCause = (keys: string[], causeOf: (key: string) => Maybe<string>): Maybe<string> =>
  keys.reduce((found, key) => (found.isSome() ? found : causeOf(key)), Maybe.none<string>());

const misnamedCause = (key: string, value: unknown): Maybe<string> => {
  if (!fields.includes(key)) {
    return Maybe.some(`answered the unknown field ${quoted(key)}`);
  }
  if (key !== 'decision') {
    return Maybe.none();
  }
  if (typeof value !== 'string') {
    return Maybe.some('answered decision with a value it does not take');
  }
  return decisions.includes(value)
    ? Maybe.none()
    : Maybe.some(`answered the unknown decision ${quoted(value)}`);
};

// `body` and `trust` only with allow, `trust` only at deliver, `reason` only with refuse and hold.
const isTakenBy = (field: Field, decision: Decision, point: GatePoint): boolean => {
  if (field === 'reason') {
    return decision !== 'allow';
  }
  if (field === 'body') {
    return decision === 'allow';
  }
  return field === 'decision' || (decision === 'allow' && point === 'deliver');
};

const takesValue = (field: Field, value: unknown): boolean =>
  field === 'trust' ? value === 'untrusted' : typeof value === 'string';

const reasoned = (decision: 'refuse' | 'hold', text: string): Judged =>
  Reason.parse(text).fold(
    (): Judged => ({ cause: 'gave an empty reason' }),
    (reason) => ({ decision, reason }),
  );

const allowed = (answer: Record<string, unknown>): Judged => {
  const trust = answer.trust === 'untrusted' ? { trust: 'untrusted' as const } : {};
  if (answer.body === undefined) {
    return { decision: 'allow', ...trust };
  }
  try {
    return { decision: 'allow', body: Body.create(answer.body as string), ...trust };
  } catch (error) {
    // Stryker disable next-line ConditionalExpression: Body.create throws only its DomainError; anything else is a defect to surface
    if (error instanceof DomainError) {
      return { cause: 'rewrote the body against ADR 0018' };
    }
    throw error;
  }
};
