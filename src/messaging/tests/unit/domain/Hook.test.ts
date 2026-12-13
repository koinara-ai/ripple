import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Hook } from '@/messaging/domain/value-objects/Hook';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { HookSet, type HookTable } from '@/messaging/domain/value-objects/HookSet';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { Rate } from '@/messaging/domain/value-objects/Rate';
import { Maybe } from '@/shared/domain/Maybe';

const hookOf = (
  filters: Partial<HookTable>,
  decision: Partial<HookTable> = { decide: 'accept' },
): Hook => {
  const creation = HookSet.create([{ name: 'scan', on: 'send', ...decision, ...filters }]);
  if ('refusals' in creation) {
    throw new Error(creation.refusals[0].message);
  }
  const [hook] = creation.hookSet.chainOf('send');
  if (hook === undefined) {
    throw new Error('No send hook');
  }
  return hook;
};

const message = (from: string, to: string, kind = 'note') => ({
  from: AgentName.fromPrimitives(from),
  to: AgentName.fromPrimitives(to),
  kind: Kind.create(kind),
});

describe('A hook', () => {
  it('matches every message when it has no filter', () => {
    const hook = hookOf({});

    expect(hook.matches(message('lead', 'builder-1', 'question'))).toBe(true);
  });

  it.each([
    [{ from: 'lead' }, message('lead', 'builder-1'), true],
    [{ from: 'lead' }, message('leader', 'builder-1'), false],
    [{ to: 'builder-1' }, message('lead', 'builder-1'), true],
    [{ to: 'builder-1' }, message('lead', 'builder-2'), false],
    [{ kind: 'question' }, message('lead', 'builder-1', 'question'), true],
    [{ kind: 'question' }, message('lead', 'builder-1', 'note'), false],
  ])('with the filter %p matches exactly: %p is %p', (filters, subject, matches) => {
    expect(hookOf(filters).matches(subject)).toBe(matches);
  });

  it.each([
    ['builder-*', 'builder-1', true],
    ['builder-*', 'builder', false],
    ['b*', 'builder-1', true],
    ['b*', 'lead', false],
    ['*', 'lead', true],
  ])('with to = %p matches %p by its start: %p', (pattern, to, matches) => {
    expect(hookOf({ to: pattern }).matches(message('lead', to))).toBe(matches);
    expect(hookOf({ from: pattern }).matches(message(to, 'lead'))).toBe(matches);
  });

  it('needs every filter it has to match', () => {
    const hook = hookOf({ from: 'lead', to: 'builder-*', kind: 'question' });

    expect(hook.matches(message('lead', 'builder-1', 'note'))).toBe(false);
    expect(hook.matches(message('lead', 'reviewer', 'question'))).toBe(false);
    expect(hook.matches(message('coordinator', 'builder-1', 'question'))).toBe(false);
  });

  it('gives its rate only when it has one', () => {
    expect(
      hookOf({ rate: { messages: 3, seconds: 60 } })
        .rate()
        .isSome(),
    ).toBe(true);
    expect(hookOf({}).rate().isNone()).toBe(true);
  });

  it('decides as declared', () => {
    expect(hookOf({}).verdict()).toStrictEqual({ decision: 'accept' });
    expect(hookOf({ decide: 'refuse', reason: 'No.' }).verdict()).toMatchObject({
      decision: 'refuse',
      reason: { value: 'No.' },
    });
  });

  it('decides by the report of its run when it runs a command, never by itself', () => {
    const hook = hookOf({}, { run: ['check'] });

    expect(() => hook.verdict()).toThrow('The command hook scan decides by its report.');
  });

  it('judges no report at an audit point, where no verdict is given', () => {
    const hook = Hook.create({
      name: HookName.parse('audit').getOrThrow(),
      point: 'sent',
      filters: { from: Maybe.none(), to: Maybe.none(), kind: Maybe.none() },
      action: { run: ['/bin/log'], timeoutMs: 5_000, onFailure: 'closed' },
      tellSender: false,
      isDefault: false,
    });

    expect(() => hook.judge(HookReport.notStarted())).toThrow(
      'The hook audit is not a gate command hook.',
    );
  });

  it('runs nothing when it decides by itself', () => {
    expect(hookOf({}).command()).toEqual(Maybe.none());
    expect(() => hookOf({}).judge(HookReport.notStarted())).toThrow(
      'The hook scan is not a gate command hook.',
    );
  });
});

describe('A command hook', () => {
  it('waits 5000 ms and fails closed unless its table says otherwise', () => {
    expect(hookOf({}, { run: ['check'] }).toPrimitives()).toMatchObject({
      run: ['check'],
      timeoutMs: 5000,
      onFailure: 'closed',
    });
    expect(
      hookOf({}, { run: ['check'], timeout_ms: 800, on_failure: 'open' }).toPrimitives(),
    ).toMatchObject({ timeoutMs: 800, onFailure: 'open' });
  });

  it('gives what it runs and its timeout', () => {
    const hook = hookOf({}, { run: ['check', '--strict'], timeout_ms: 800 });

    expect(hook.command()).toEqual(Maybe.some({ run: ['check', '--strict'], timeoutMs: 800 }));
  });

  it('judges the report of its run at its gate, with its on_failure', () => {
    const hook = hookOf({}, { run: ['check'], on_failure: 'open' });
    const held = HookReport.ended({
      ending: { status: 0 },
      stdout: new TextEncoder().encode('{"decision":"hold","reason":"r"}'),
      stderr: '',
    });

    expect(hook.judge(HookReport.notStarted())).toEqual({
      decision: 'fail',
      cause: 'could not start',
      onFailure: 'open',
    });
    expect(hook.judge(held)).toMatchObject({ cause: 'answered hold, which send does not allow' });
  });

  it('reads back its filters as written', () => {
    const hook = hookOf({ from: 'lead', to: 'builder-*', kind: 'question' });

    expect(hook.toPrimitives()).toMatchObject({ from: 'lead', to: 'builder-*', kind: 'question' });
  });
});

describe('A rate', () => {
  const rate = Rate.parse({ messages: 60, seconds: 600 }).getOrThrow();

  it('is reached at its count of messages, and not one below', () => {
    expect(rate.isReachedBy(60)).toBe(true);
    expect(rate.isReachedBy(61)).toBe(true);
    expect(rate.isReachedBy(59)).toBe(false);
  });

  it('counts from its number of seconds before now, that moment included', () => {
    const now = new Date('2026-12-13T10:10:00.000Z');

    expect(rate.countsSince(now)).toEqual(new Date('2026-12-13T10:00:00.000Z'));
  });
});
