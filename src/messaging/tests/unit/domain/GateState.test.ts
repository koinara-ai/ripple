import { describe, expect, it } from 'bun:test';
import { Body } from '@/messaging/domain/value-objects/Body';
import { GateState } from '@/messaging/domain/value-objects/GateState';
import type { Hook } from '@/messaging/domain/value-objects/Hook';
import { HookSet, type HookTable } from '@/messaging/domain/value-objects/HookSet';

const hookSetOf = (tables: HookTable[]): HookSet => {
  const creation = HookSet.create(tables);
  if ('refusals' in creation) {
    throw new Error(creation.refusals[0].message);
  }
  return creation.hookSet;
};

// The one hook of a gate, so a test never runs without the hook it arranged.
const onlyHookOf = (tables: HookTable[], gate: 'send' | 'deliver' = 'send'): Hook => {
  const [hook, ...others] = hookSetOf([{ name: 'loop-guard', off: true }, ...tables]).chainOf(gate);
  if (hook === undefined || others.length > 0) {
    throw new Error('The test arranges exactly one hook.');
  }
  return hook;
};

const body = Body.create('Ready for review.');

// A chain as a gate runs it: each hook's verdict folded in order, until one ends the chain.
const run = (chain: Hook[], start = GateState.open(body)): GateState =>
  chain.reduce((state, hook) => (state.isOver() ? state : state.fold(hook, hook.verdict())), start);

describe('A gate', () => {
  it('lets a message through when every hook allows it', () => {
    const hook = onlyHookOf([{ name: 'trusted', on: 'send', decide: 'accept' }]);

    const allowed = GateState.open(body).fold(hook, { decision: 'allow' });

    expect(allowed.isOver()).toBe(false);
    expect(allowed.outcome()).toEqual({ verdict: 'pass', body });
  });

  it('runs its hooks in file order, loop-guard first on deliver', () => {
    const hookSet = hookSetOf([
      { name: 'one', on: 'deliver', decide: 'accept', from: 'nobody' },
      { name: 'two', on: 'deliver', decide: 'refuse', reason: 'No.' },
    ]);

    expect(hookSet.chainOf('deliver').map(({ name }) => name.value)).toEqual([
      'loop-guard',
      'one',
      'two',
    ]);
  });

  it('ends its chain at the first refusal, with that hook and reason', () => {
    const chain = hookSetOf([
      { name: 'first', on: 'send', decide: 'refuse', reason: 'First.' },
      { name: 'second', on: 'send', decide: 'refuse', reason: 'Second.' },
    ]).chainOf('send');

    const outcome = run(chain).outcome();

    expect(outcome).toMatchObject({
      verdict: 'refuse',
      hook: { value: 'first' },
      reason: { value: 'First.' },
      tellSender: true,
    });
  });

  it('ends its chain at the first hold, recording every hook that ran', () => {
    const [look, stop, later] = hookSetOf([
      { name: 'loop-guard', off: true },
      { name: 'look', on: 'deliver', decide: 'accept', kind: 'question' },
      { name: 'stop', on: 'deliver', decide: 'hold', reason: 'Wait.' },
      { name: 'later', on: 'deliver', decide: 'refuse', reason: 'No.' },
    ]).chainOf('deliver');
    if (look === undefined || stop === undefined || later === undefined) {
      throw new Error('The test arranges three deliver hooks.');
    }

    const held = run([stop, later], GateState.open(body).fold(look, { decision: 'allow' }));

    expect(held.isOver()).toBe(true);
    expect(held.outcome()).toMatchObject({
      verdict: 'hold',
      hook: { value: 'stop' },
      reason: { value: 'Wait.' },
      tellSender: false,
      hooksRun: [{ value: 'look' }, { value: 'stop' }],
    });
  });

  it('ends only its own chain on accept, so the deliver gate still runs after a send accept', () => {
    const hookSet = hookSetOf([
      { name: 'trusted', on: 'send', decide: 'accept' },
      { name: 'blocked', on: 'send', decide: 'refuse', reason: 'No.' },
      { name: 'loop-guard', off: true },
      { name: 'stop', on: 'deliver', decide: 'hold', reason: 'Wait.' },
    ]);

    const sent = run(hookSet.chainOf('send'));
    const delivered = run(hookSet.chainOf('deliver'), sent.nextGate());

    expect(sent.outcome()).toEqual({ verdict: 'pass', body });
    expect(delivered.outcome()).toMatchObject({ verdict: 'hold', hook: { value: 'stop' } });
  });

  it('takes no verdict once its chain ended', () => {
    const hook = onlyHookOf([{ name: 'trusted', on: 'send', decide: 'accept' }]);
    const ended = GateState.open(body).fold(hook, hook.verdict());

    expect(() => ended.fold(hook, { decision: 'allow' })).toThrow(
      'The chain had ended when the hook trusted gave its verdict.',
    );
  });

  it.each([
    ['refused', 'refuse'],
    ['held', 'hold'],
  ])('hands no message to the next gate once it %s it', (_, decide) => {
    const hook = onlyHookOf([{ name: 'stop', on: 'deliver', decide, reason: 'No.' }], 'deliver');

    const stopped = run([hook]);

    expect(() => stopped.nextGate()).toThrow('A message a gate stopped reaches no later gate.');
  });

  it('records every hook it ran, whatever the outcome', () => {
    const chain = hookSetOf([
      { name: 'loop-guard', off: true },
      { name: 'look', on: 'deliver', decide: 'accept', from: 'nobody' },
      { name: 'other', on: 'deliver', decide: 'accept', from: 'nobody' },
    ]).chainOf('deliver');

    const passed = chain.reduce(
      (state, hook) => state.fold(hook, { decision: 'allow' }),
      GateState.open(body),
    );

    expect(passed.ran().map(({ value }) => value)).toEqual(['look', 'other']);
  });
});
