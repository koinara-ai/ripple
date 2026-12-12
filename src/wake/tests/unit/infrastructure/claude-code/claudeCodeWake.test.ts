import { describe, expect, it } from 'bun:test';
import { claudeCodeWake } from '@/wake/infrastructure/adapters/claude-code/claudeCodeWake';

describe('Waking through Claude Code', () => {
  it('adds the inbox socket helper to a Claude Code entry', () => {
    expect(claudeCodeWake.additionsFor('claude-code')).toEqual({
      headersFromEnvironment: {},
      keys: {
        headersHelper:
          'printf \'{"Ripple-Claude-Code-Socket":"%s"}\' "$CLAUDE_CODE_MESSAGING_SOCKET"',
      },
    });
  });

  it('adds nothing to OpenCode and OMP entries, which have no inbox to report', () => {
    for (const harness of ['opencode', 'omp'] as const) {
      expect(claudeCodeWake.additionsFor(harness)).toEqual({
        headersFromEnvironment: {},
        keys: {},
      });
    }
  });
});
