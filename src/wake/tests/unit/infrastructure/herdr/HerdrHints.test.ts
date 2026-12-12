import { describe, expect, it } from 'bun:test';
import { HerdrHints } from '@/wake/infrastructure/adapters/herdr/HerdrHints';

const request = (headers: Record<string, string>) => new Headers(headers);

describe('The Herdr delivery hints', () => {
  it('records the pane and the socket an agent sends', () => {
    const hints = new HerdrHints();

    hints.record(
      'builder',
      request({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': '/run/herdr.sock' }),
    );

    const hint = hints.hintFor('builder').getOrThrow();
    expect(hint.pane).toBe('w1:p2');
    expect(hint.socket.getOrThrow()).toBe('/run/herdr.sock');
  });
  it('records nothing for a request without the headers', () => {
    const hints = new HerdrHints();

    hints.record('builder', request({}));

    expect(hints.hintFor('builder').isNone()).toBe(true);
  });
  it('records nothing for an empty pane, as a session outside Herdr sends', () => {
    const hints = new HerdrHints();

    hints.record('builder', request({ 'Ripple-Herdr-Pane': '', 'Ripple-Herdr-Socket': '' }));

    expect(hints.hintFor('builder').isNone()).toBe(true);
  });
  it("keeps the pane and leaves the socket to Herdr's default when none is sent", () => {
    const hints = new HerdrHints();

    hints.record('builder', request({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': '' }));

    const hint = hints.hintFor('builder').getOrThrow();
    expect(hint.pane).toBe('w1:p2');
    expect(hint.socket.isNone()).toBe(true);
  });
  it("keeps each agent's pane apart", () => {
    const hints = new HerdrHints();

    hints.record('builder', request({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    hints.record('coordinator', request({ 'Ripple-Herdr-Pane': 'w1:p1' }));

    expect(hints.hintFor('builder').getOrThrow().pane).toBe('w1:p2');
    expect(hints.hintFor('reviewer').isNone()).toBe(true);
  });
  it('replaces a hint with a newer one', () => {
    const hints = new HerdrHints();
    hints.record('builder', request({ 'Ripple-Herdr-Pane': 'w1:p2' }));

    hints.record('builder', request({ 'Ripple-Herdr-Pane': 'w2:p1' }));

    expect(hints.hintFor('builder').getOrThrow().pane).toBe('w2:p1');
  });
  // The latest request decides (ADR 0022): a session that has left Herdr is not reached.
  it.each([
    ['an empty pane', { 'Ripple-Herdr-Pane': '', 'Ripple-Herdr-Socket': '/run/herdr.sock' }],
    ['no pane', {}],
  ])('clears the hint when a later request sends %s', (_case, headers) => {
    const hints = new HerdrHints();
    hints.record('builder', request({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    hints.record('coordinator', request({ 'Ripple-Herdr-Pane': 'w1:p1' }));

    hints.record('builder', request(headers));

    expect(hints.hintFor('builder').isNone()).toBe(true);
    expect(hints.hintFor('coordinator').getOrThrow().pane).toBe('w1:p1');
  });
});
