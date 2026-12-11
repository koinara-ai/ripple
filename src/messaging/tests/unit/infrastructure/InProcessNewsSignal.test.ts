import { describe, expect, it } from 'bun:test';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { InProcessNewsSignal } from '../../../infrastructure/adapters/InProcessNewsSignal';

const now = new Date('2026-12-11T09:30:12.345Z');
const builder = AgentName.create('builder-1');
const coordinator = AgentName.create('coordinator');

// A deadline far enough away that only a raise, an abort or a stop can end a subscription first.
const farDeadline = new Date(now.getTime() + 60_000);

const createSignal = () => new InProcessNewsSignal();

describe('The in-process news signal', () => {
  it('ends a subscription of an agent when its signal is raised', async () => {
    const signal = createSignal();
    const subscription = signal.next(builder, farDeadline, new AbortController().signal);

    signal.raise([builder]);

    expect(await subscription).toBe('raised');
  });

  it('tells whether an agent has a live subscription, which a raise ends', async () => {
    const signal = createSignal();
    const subscription = signal.next(builder, farDeadline, new AbortController().signal);
    const whileLive = [signal.isWaiting(builder), signal.isWaiting(coordinator)];

    signal.raise([builder]);

    await subscription;
    expect(whileLive).toEqual([true, false]);
    expect(signal.isWaiting(builder)).toBe(false);
  });

  it.todo('leaves the subscriptions of other agents waiting');
  it.todo('ends every subscription of the agent with one raise');
  it.todo('ends a subscription at its deadline');
  it.todo('ends a subscription when its client aborts, at once when it already had');
  it.todo('ends every subscription as at its deadline when stopped, and every later one at once');
});
