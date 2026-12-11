import { describe, expect, it } from 'bun:test';
import { HerdrHints } from '@/messaging/infrastructure/adapters/herdr/HerdrHints';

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
});
