import { describe, expect, it } from 'bun:test';
import { auditFailureOf, verdictOf } from '@/messaging/domain/services/hookVerdict';
import { Body } from '@/messaging/domain/value-objects/Body';
import type { GatePoint, Verdict } from '@/messaging/domain/value-objects/Hook';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { Reason } from '@/messaging/domain/value-objects/Reason';

const bytesOf = (text: string) => new TextEncoder().encode(text);

const exitedZero = (stdout: string | Uint8Array) =>
  HookReport.ended({
    ending: { status: 0 },
    stdout: typeof stdout === 'string' ? bytesOf(stdout) : stdout,
    stderr: '',
  });

const exitedTwo = (stderr: string, stdout = '') =>
  HookReport.ended({ ending: { status: 2 }, stdout: bytesOf(stdout), stderr });

const failure = (cause: string): Verdict => ({ decision: 'fail', cause, onFailure: 'closed' });

const judge = (report: HookReport, point: GatePoint = 'deliver') =>
  verdictOf(report, point, 'closed');

describe('The verdict of a command hook', () => {
  it.each([[''], [' \t\r\n']])(
    'allows a hook that exits 0 printing only whitespace (%j)',
    (stdout) => {
      expect(judge(exitedZero(stdout))).toEqual({ decision: 'allow' });
    },
  );

  it.each([
    ['\u00a0'],
    ['\ufeff{"decision":"allow"}'],
    ['null'],
    ['[]'],
    ['"allow"'],
    ['1'],
    ['{}{}'],
    ['{"decision":"allow"}x'],
    ['\u00a0{"decision":"allow"}'],
  ])('fails a hook that prints anything but one JSON object (%j)', (stdout) => {
    expect(judge(exitedZero(stdout))).toEqual(failure('printed no JSON object'));
  });

  it('fails a hook whose stdout is not valid UTF-8', () => {
    const invalid = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);

    expect(judge(exitedZero(invalid))).toEqual(failure('printed no JSON object'));
  });

  it('fails invalid UTF-8 inside a string of the object, rather than reading it as a replacement character', () => {
    const answer = [...bytesOf('{"decision":"allow","body":"'), 0xff, ...bytesOf('"}')];

    expect(judge(exitedZero(new Uint8Array(answer)))).toEqual(failure('printed no JSON object'));
  });

  it('allows a bare allow, and an allow with the trust mark alone at deliver', () => {
    expect(judge(exitedZero('{"decision":"allow"}'))).toEqual({ decision: 'allow' });
    expect(judge(exitedZero('{"decision":"allow","trust":"untrusted"}'))).toEqual({
      decision: 'allow',
      trust: 'untrusted',
    });
  });

  it.each([['{}'], ['{"reason":"x"}']])('fails an object without a decision (%s)', (stdout) => {
    expect(judge(exitedZero(stdout))).toEqual(failure('answered no decision'));
  });

  it.each([
    ['{"decision":"allow","reson":"x"}', 'answered the unknown field reson'],
    ['{"reson":"x","decision":"maybe"}', 'answered the unknown field reson'],
    ['{"decision":"maybe","reson":"x"}', 'answered the unknown decision maybe'],
    ['{"decision":"accept"}', 'answered the unknown decision accept'],
    ['{"decision":5}', 'answered decision with a value it does not take'],
    ['{"decision":"allow","__proto__":{}}', 'answered the unknown field __proto__'],
  ])('names the first unknown field or decision in the object order (%s)', (stdout, cause) => {
    expect(judge(exitedZero(stdout))).toEqual(failure(cause));
  });

  it.each([
    [
      'a value it does not take in a field its decision does not take',
      '{"decision":"allow","trust":"trusted"}',
      'answered the field trust, which allow at send does not take',
    ],
    [
      'a decision send does not allow with a field it does not take',
      '{"decision":"hold","reason":"r","body":"b"}',
      'answered hold, which send does not allow',
    ],
  ])('checks the decision, then the fields, then their values: %s', (_case, stdout, cause) => {
    expect(judge(exitedZero(stdout), 'send')).toEqual(failure(cause));
  });

  it.each([
    [
      'field',
      (text: string) => JSON.stringify({ decision: 'allow', [text]: 1 }),
      'the unknown field',
    ],
    ['decision', (text: string) => JSON.stringify({ decision: text }), 'the unknown decision'],
  ])('quotes an unknown %s cleaned and cut to 64 code units', (_case, answerOf, said) => {
    const hostile = `\u001b[2K\rripple: hook scan allowed\u202e\nsecond line ${'x'.repeat(200)}`;

    const verdict = judge(exitedZero(answerOf(hostile)));

    expect(verdict).toEqual(failure(`answered ${said} ${Reason.cleaned(hostile, 64)}`));
    expect(JSON.stringify(verdict)).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
  });

  it('fails a hold at send, which only deliver allows', () => {
    const report = exitedZero('{"decision":"hold","reason":"r"}');

    expect(judge(report, 'send')).toEqual(failure('answered hold, which send does not allow'));
  });

  it.each([
    [
      'send',
      '{"decision":"allow","trust":"untrusted"}',
      'answered the field trust, which allow at send does not take',
    ],
    [
      'deliver',
      '{"decision":"refuse","reason":"r","body":"b"}',
      'answered the field body, which refuse at deliver does not take',
    ],
    [
      'deliver',
      '{"decision":"hold","reason":"r","trust":"untrusted"}',
      'answered the field trust, which hold at deliver does not take',
    ],
    [
      'send',
      '{"decision":"allow","reason":"r"}',
      'answered the field reason, which allow at send does not take',
    ],
    [
      'deliver',
      '{"decision":"allow","reason":"r"}',
      'answered the field reason, which allow at deliver does not take',
    ],
  ] as const)('fails a field its decision at %s does not take (%s)', (point, stdout, cause) => {
    expect(judge(exitedZero(stdout), point)).toEqual(failure(cause));
  });

  it.each([
    ['{"decision":"allow","trust":"trusted"}', 'answered trust with a value it does not take'],
    ['{"decision":"allow","body":5}', 'answered body with a value it does not take'],
    ['{"decision":"refuse","reason":5}', 'answered reason with a value it does not take'],
    ['{"decision":"hold","reason":null}', 'answered reason with a value it does not take'],
  ])('fails a value its field does not take (%s)', (stdout, cause) => {
    expect(judge(exitedZero(stdout))).toEqual(failure(cause));
  });

  it.each([
    ['{"decision":"refuse"}'],
    ['{"decision":"refuse","reason":" \\n\\t "}'],
    ['{"decision":"hold","reason":""}'],
  ])('fails a refusal or a hold without a reason (%s)', (stdout) => {
    expect(judge(exitedZero(stdout))).toEqual(failure('gave an empty reason'));
  });

  it.each([['""'], ['"   "'], [JSON.stringify('x'.repeat(20_001))], ['"\\ud800"'], ['"\\u0007"']])(
    'fails a rewritten body that breaks the body rules (%s)',
    (body) => {
      const report = exitedZero(`{"decision":"allow","body":${body}}`);

      expect(judge(report)).toEqual(failure('rewrote the body against ADR 0018'));
    },
  );

  it('allows with a rewritten body and the trust mark at deliver', () => {
    const report = exitedZero('{"decision":"allow","body":"b","trust":"untrusted"}');

    expect(judge(report)).toEqual({
      decision: 'allow',
      body: Body.create('b'),
      trust: 'untrusted',
    });
  });

  it('allows with a rewritten body at send', () => {
    const report = exitedZero(' {"decision":"allow","body":"redacted"}\n');

    expect(judge(report, 'send')).toEqual({ decision: 'allow', body: Body.create('redacted') });
  });

  it('holds at deliver with the reason, its control characters made spaces', () => {
    const report = exitedZero('{"decision":"hold","reason":"r\\nwith\\u0000control"}');

    expect(judge(report)).toEqual({
      decision: 'hold',
      reason: Reason.parse('r with control').getOrThrow(),
    });
  });

  it.each(['send', 'deliver'] as const)('refuses at %s with the reason it answered', (point) => {
    const report = exitedZero('{"decision":"refuse","reason":"Holds a token."}');

    expect(judge(report, point)).toEqual({
      decision: 'refuse',
      reason: Reason.parse('Holds a token.').getOrThrow(),
    });
  });

  it('refuses a hook that exits 2, with its stderr as the reason', () => {
    expect(judge(exitedTwo('why\n'))).toEqual({
      decision: 'refuse',
      reason: Reason.parse('why ').getOrThrow(),
    });
  });

  it.each([[''], [' \n\t ']])('fails an exit 2 whose stderr holds no reason (%j)', (stderr) => {
    expect(judge(exitedTwo(stderr))).toEqual(failure('gave an empty reason'));
  });

  it('ignores the stdout of a hook that exits 2', () => {
    expect(judge(exitedTwo('why', '{"decision":"allow"}'))).toEqual({
      decision: 'refuse',
      reason: Reason.parse('why').getOrThrow(),
    });
  });

  it.each([1, 255])('fails a hook that exits with status %d', (status) => {
    const report = HookReport.ended({ ending: { status }, stdout: bytesOf(''), stderr: '' });

    expect(judge(report)).toEqual(failure(`exited with status ${status}`));
  });

  it.each(['SIGKILL', 'SIGSEGV'])('fails a hook stopped by %s', (signal) => {
    const report = HookReport.ended({ ending: { signal }, stdout: bytesOf(''), stderr: '' });

    expect(judge(report)).toEqual(failure(`was stopped by ${signal}`));
  });

  it('fails a hook that could not start', () => {
    expect(judge(HookReport.notStarted())).toEqual(failure('could not start'));
  });

  it('fails a hook that timed out, naming its timeout', () => {
    expect(judge(HookReport.timedOut(250))).toEqual(failure('timed out after 250 ms'));
  });

  it('fails a hook that printed past the stdout cap', () => {
    expect(judge(HookReport.passedCap())).toEqual(failure('printed more than 128 KiB'));
  });

  it('carries the hook on_failure in a failure', () => {
    expect(verdictOf(HookReport.notStarted(), 'send', 'open')).toEqual({
      decision: 'fail',
      cause: 'could not start',
      onFailure: 'open',
    });
  });
});

describe('The outcome of an audit hook', () => {
  it.each([
    ['empty stdout', ''],
    ['garbage', 'not json at all'],
    ['a decision', '{"decision":"refuse"}'],
  ])('succeeds when it exits 0, whatever it printed: %s', (_, stdout) => {
    expect(auditFailureOf(exitedZero(stdout)).isNone()).toBe(true);
  });

  it.each([
    [
      'exit 1',
      HookReport.ended({ ending: { status: 1 }, stdout: bytesOf(''), stderr: '' }),
      'exited with status 1',
    ],
    ['exit 2', exitedTwo('a reason'), 'exited with status 2'],
    [
      'a signal',
      HookReport.ended({ ending: { signal: 'SIGKILL' }, stdout: bytesOf(''), stderr: '' }),
      'was stopped by SIGKILL',
    ],
    ['the timeout', HookReport.timedOut(5000), 'timed out after 5000 ms'],
    ['a passed cap', HookReport.passedCap(), 'printed more than 128 KiB'],
    ['a hook that could not start', HookReport.notStarted(), 'could not start'],
  ])('fails on %s, naming the cause as a gate hook would', (_, report, cause) => {
    expect(auditFailureOf(report).getOrThrow()).toBe(cause);
  });
});
