import { describe, expect, it } from 'bun:test';
import { InSessionNotifier } from '@/wake/infrastructure/adapters/in-session/InSessionNotifier';
import { inSessionWake } from '@/wake/infrastructure/adapters/in-session/inSessionWake';

describe('Waking through a wake path inside the session', () => {
  it('adds nothing to any harness entry: the path calls the news tool with the agent token', () => {
    for (const harness of ['claude-code', 'opencode', 'omp', 'plugin'] as const) {
      expect(inSessionWake.additionsFor(harness)).toEqual({ headersFromEnvironment: {}, keys: {} });
    }
  });

  it('binds a notifier that holds news requests', () => {
    expect(inSessionWake.bind(async () => ({ unread: 0, other: 0 }))).toBeInstanceOf(
      InSessionNotifier,
    );
  });
});
