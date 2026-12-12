import { describe, expect, it } from 'bun:test';
import { ClaudeCodeHints } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeHints';

const request = (headers: Record<string, string>) => new Headers(headers);

describe('The Claude Code delivery hints', () => {
  it("records the inbox socket an agent's session sends", () => {
    const hints = new ClaudeCodeHints();

    hints.record('builder', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/41.sock' }));

    expect(hints.socketFor('builder').getOrThrow()).toBe('/tmp/cc-socks/41.sock');
  });
  it('records nothing for an empty header, as a session without messaging sends', () => {
    const hints = new ClaudeCodeHints();

    hints.record('builder', request({ 'Ripple-Claude-Code-Socket': '' }));

    expect(hints.socketFor('builder').isNone()).toBe(true);
  });
  it('records nothing for a request without the header', () => {
    const hints = new ClaudeCodeHints();

    hints.record('builder', request({}));

    expect(hints.socketFor('builder').isNone()).toBe(true);
  });
  it('replaces a socket with a newer one', () => {
    const hints = new ClaudeCodeHints();
    hints.record('builder', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/41.sock' }));

    hints.record('builder', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/57.sock' }));

    expect(hints.socketFor('builder').getOrThrow()).toBe('/tmp/cc-socks/57.sock');
  });
  // The latest request decides (ADR 0028): a session that has left Claude Code is not reached.
  it.each([
    ['an empty socket', { 'Ripple-Claude-Code-Socket': '' }],
    ['no socket', {}],
  ])('forgets a socket when a later request sends %s', (_case, headers) => {
    const hints = new ClaudeCodeHints();
    hints.record('builder', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/41.sock' }));
    hints.record('coordinator', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/9.sock' }));

    hints.record('builder', request(headers));

    expect(hints.socketFor('builder').isNone()).toBe(true);
    expect(hints.socketFor('coordinator').getOrThrow()).toBe('/tmp/cc-socks/9.sock');
  });
  it("keeps each agent's socket apart", () => {
    const hints = new ClaudeCodeHints();

    hints.record('builder', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/41.sock' }));
    hints.record('coordinator', request({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/9.sock' }));

    expect(hints.socketFor('builder').getOrThrow()).toBe('/tmp/cc-socks/41.sock');
    expect(hints.socketFor('reviewer').isNone()).toBe(true);
  });
});
