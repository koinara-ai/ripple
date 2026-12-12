import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { ClaudeCodeHints } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeHints';
import { ClaudeCodeNotifier } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeNotifier';
import type { HerdrClient } from '@/wake/infrastructure/adapters/herdr/HerdrClient';
import { HerdrHints } from '@/wake/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/wake/infrastructure/adapters/herdr/HerdrNotifier';
import { WakeRoutes } from '@/wake/infrastructure/WakeRoutes';

const builder = AgentName.create('builder');
const reviewer = AgentName.create('reviewer');
const oneUnread = async () => ({ unread: 1, other: 0 });

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await Bun.sleep(1);
  }
};

// Herdr and Claude Code routes over stub clients that record what they deliver.
const herdrAndClaudeCode = () => {
  const delivered: string[] = [];
  const herdr: HerdrClient = {
    status: async () => 'idle',
    prompt: async (hint) => {
      delivered.push(`herdr ${hint.pane}`);
    },
    watch: () => () => undefined,
    close: () => undefined,
  };
  const routes = new WakeRoutes([
    new HerdrNotifier(new HerdrHints(), herdr, oneUnread),
    new ClaudeCodeNotifier(
      new ClaudeCodeHints(),
      {
        post: async (socket) => {
          delivered.push(`claude-code ${socket}`);
        },
        close: () => undefined,
      },
      oneUnread,
    ),
  ]);
  return { routes, delivered };
};

describe('The wake routes over the hints each request reports', () => {
  it('wakes through Herdr, first in wake order, an agent whose requests report both', async () => {
    const { routes, delivered } = herdrAndClaudeCode();
    routes.recordHint(
      'builder',
      new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Claude-Code-Socket': '/tmp/cc/41.sock' }),
    );

    routes.recordHint('reviewer', new Headers({ 'Ripple-Claude-Code-Socket': '/tmp/cc/57.sock' }));

    routes.notify(builder);
    await settle(() => delivered.includes('herdr w1:p2'));
    // The barrier: a Claude Code delivery that comes after any the builder would have had.
    routes.notify(reviewer);
    await settle(() => delivered.includes('claude-code /tmp/cc/57.sock'));

    expect(delivered).toEqual(['herdr w1:p2', 'claude-code /tmp/cc/57.sock']);
  });

  it.each([
    ['an empty pane', { 'Ripple-Herdr-Pane': '', 'Ripple-Claude-Code-Socket': '/tmp/cc/41.sock' }],
    ['no pane', { 'Ripple-Claude-Code-Socket': '/tmp/cc/41.sock' }],
  ])('wakes through Claude Code once a later request sends %s', async (_case, headers) => {
    const { routes, delivered } = herdrAndClaudeCode();
    routes.recordHint(
      'builder',
      new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Claude-Code-Socket': '/tmp/cc/41.sock' }),
    );

    routes.recordHint('reviewer', new Headers({ 'Ripple-Herdr-Pane': 'w1:p3' }));

    routes.recordHint('builder', new Headers(headers));
    routes.notify(builder);
    // The barrier: a Herdr delivery that comes after any the builder would have had.
    routes.notify(reviewer);
    await settle(() => delivered.includes('herdr w1:p3'));

    expect(delivered).toEqual(['claude-code /tmp/cc/41.sock', 'herdr w1:p3']);
  });
});
