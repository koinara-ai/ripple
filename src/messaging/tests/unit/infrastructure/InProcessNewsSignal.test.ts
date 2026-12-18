import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { InProcessNewsSignal } from '@/messaging/infrastructure/adapters/InProcessNewsSignal';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';

const now = new Date('2026-12-11T09:30:12.345Z');
const builder = AgentName.create('builder-1');
const coordinator = AgentName.create('coordinator');

// A deadline far enough away that only a raise, an abort or a stop can end a subscription first.
const farDeadline = new Date(now.getTime() + 60_000);

const createSignal = () => new InProcessNewsSignal(new FixedClock(now));

describe('The in-process news signal', () => {
  it('ends a subscription of an agent when its signal is raised', async () => {
    const signal = createSignal();
    const subscription = signal.next(builder, farDeadline, new AbortController().signal);

    signal.raise([builder]);

    expect(await subscription).toBe('raised');
  });

  it('ends a subscription when its agent is one of several raised', async () => {
    const signal = createSignal();
    const subscription = signal.next(builder, farDeadline, new AbortController().signal);

    signal.raise([coordinator, builder]);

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

  it('ends every subscription of the raised agents, and leaves the others waiting', async () => {
    const signal = createSignal();
    const abort = new AbortController();
    const [builderSessions, coordinatorSession] = [
      [1, 2].map(() => signal.next(builder, farDeadline, abort.signal)),
      signal.next(coordinator, farDeadline, abort.signal),
    ];

    signal.raise([builder]);

    expect(await Promise.all(builderSessions)).toEqual(['raised', 'raised']);
    expect(signal.isWaiting(coordinator)).toBe(true);
    abort.abort();
    await coordinatorSession;
  });

  it('ends a subscription at its deadline, read on the clock, and at once when it has passed', async () => {
    const signal = createSignal();
    const abort = new AbortController().signal;

    const ends = await Promise.all([
      signal.next(builder, new Date(now.getTime() + 20), abort),
      signal.next(builder, new Date(now.getTime() - 1_000), abort),
    ]);

    expect(ends).toEqual(['deadline', 'deadline']);
    expect(signal.isWaiting(builder)).toBe(false);
  });

  it('ends a subscription when its client aborts, and at once when it already had', async () => {
    const signal = createSignal();
    const [live, gone] = [new AbortController(), new AbortController()];
    gone.abort();
    const subscriptions = [
      signal.next(builder, farDeadline, live.signal),
      signal.next(builder, farDeadline, gone.signal),
    ];

    live.abort();

    expect(await Promise.all(subscriptions)).toEqual(['aborted', 'aborted']);
    expect(signal.isWaiting(builder)).toBe(false);
  });

  it('ends every subscription as at its deadline when the daemon stops, and every later one at once', async () => {
    const signal = createSignal();
    const abort = new AbortController().signal;
    const live = [
      signal.next(builder, farDeadline, abort),
      signal.next(coordinator, farDeadline, abort),
    ];

    signal.stop();
    const later = signal.next(builder, farDeadline, abort);

    expect(await Promise.all([...live, later])).toEqual(['deadline', 'deadline', 'deadline']);
    expect([signal.isWaiting(builder), signal.isWaiting(coordinator)]).toEqual([false, false]);
  });

  // Thousands of waits answered in one burst overflow Bun's stack as their responses complete
  // (#145): a stop ends them one turn of the event loop apart.
  it('ends the subscriptions of a stop one turn of the event loop apart', async () => {
    const signal = createSignal();
    const abort = new AbortController().signal;
    const [first, second] = [
      signal.next(builder, farDeadline, abort),
      signal.next(coordinator, farDeadline, abort),
    ];

    signal.stop();
    const secondWhenFirstEnded = await first.then(() => Bun.peek.status(second));

    expect(secondWhenFirstEnded).toBe('pending');
    expect(await second).toBe('deadline');
  });

  it('keeps no raise for later: a subscription after it waits on to its deadline', async () => {
    const signal = createSignal();
    signal.raise([builder]);

    const end = await signal.next(
      builder,
      new Date(now.getTime() + 20),
      new AbortController().signal,
    );

    expect(end).toBe('deadline');
  });
});
