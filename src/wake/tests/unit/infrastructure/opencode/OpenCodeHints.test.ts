import { describe, expect, it } from 'bun:test';
import { OpenCodeHints } from '@/wake/infrastructure/adapters/opencode/OpenCodeHints';

const key = 'ai.opencode/sessionID';
const realId = 'ses_d9388a1c9ffe7foWETbFrVBbEo';
const toolCall = (sessionId: unknown) => ({ [key]: sessionId });

// The session id comes from an agent's tool call and enters a URL path: only OpenCode's own form
// passes, and anything else is treated as absent.
const recorded: [string, unknown][] = [
  ['a real id', realId],
  ['an automation run id', 'ses_aut_d9388a1c9ffe7foWETbFrVBbEo_3'],
  ['an id of exactly 128 characters', `ses_${'a'.repeat(124)}`],
];
const cleared: [string, unknown][] = [
  ['an id of 129 characters', `ses_${'a'.repeat(125)}`],
  ['an empty id', ''],
  ['the prefix alone', 'ses_'],
  ['a slash', 'ses_a/b'],
  ['a parent folder', 'ses_..'],
  ['a query', 'ses_a?x'],
  ['an encoded slash', 'ses_a%2Fb'],
  ['a fragment', 'ses_a#b'],
  ['a space', 'ses_a b'],
  ['a line break', 'ses_a\nb'],
  ['a trailing line break', 'ses_abc\n'],
  ['an upper-case prefix', 'SES_abc'],
  ['a hyphen for the underscore', 'ses-abc'],
  ['no underscore', 'sesabc'],
  ['a character before the prefix', 'xses_abc'],
  ['a Cyrillic lookalike of a letter', 'ses_аbc'],
  ['a number', 42],
  ['null', null],
  ['an object', { id: realId }],
  ['an array', [realId]],
];

describe('The OpenCode delivery hints', () => {
  it.each(recorded)('records %s', (_case, sessionId) => {
    const hints = new OpenCodeHints();

    hints.record('builder', toolCall(sessionId));

    expect(hints.sessionFor('builder').getOrThrow()).toBe(sessionId as string);
  });
  it.each(cleared)('clears the hint for %s', (_case, sessionId) => {
    const hints = new OpenCodeHints();
    hints.record('builder', toolCall(realId));

    hints.record('builder', toolCall(sessionId));

    expect(hints.sessionFor('builder').isNone()).toBe(true);
  });
  it('clears the hint for a tool call without the key', () => {
    const hints = new OpenCodeHints();
    hints.record('builder', toolCall(realId));

    hints.record('builder', { 'other/key': realId });

    expect(hints.sessionFor('builder').isNone()).toBe(true);
  });
  it('clears the hint for a tool call with no metadata', () => {
    const hints = new OpenCodeHints();
    hints.record('builder', toolCall(realId));

    hints.record('builder', {});

    expect(hints.sessionFor('builder').isNone()).toBe(true);
  });
  it("replaces an agent's session with the one its newer tool call sends", () => {
    const hints = new OpenCodeHints();
    hints.record('builder', toolCall(realId));

    hints.record('builder', toolCall('ses_newer'));

    expect(hints.sessionFor('builder').getOrThrow()).toBe('ses_newer');
  });
  it("keeps each agent's session apart, and clears only the agent whose call has none", () => {
    const hints = new OpenCodeHints();
    hints.record('builder', toolCall(realId));
    hints.record('coordinator', toolCall('ses_coordinator'));

    hints.record('builder', {});

    expect(hints.sessionFor('builder').isNone()).toBe(true);
    expect(hints.sessionFor('coordinator').getOrThrow()).toBe('ses_coordinator');
    expect(hints.sessionFor('reviewer').isNone()).toBe(true);
  });
});
