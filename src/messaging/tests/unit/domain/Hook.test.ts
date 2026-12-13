import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Hook } from '@/messaging/domain/value-objects/Hook';
import { HookSet, type HookTable } from '@/messaging/domain/value-objects/HookSet';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { Rate } from '@/messaging/domain/value-objects/Rate';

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

  it('cannot decide when it runs a command, before command hooks exist', () => {
    const hook = hookOf({}, { run: ['check'] });

    expect(() => hook.verdict()).toThrow('The command hook scan cannot run');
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
