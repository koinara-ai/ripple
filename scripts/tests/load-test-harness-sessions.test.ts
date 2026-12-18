import { describe, expect, it } from 'bun:test';
import { dirname, join } from 'node:path';
import { claudeCodeCommand, openCodeCommand } from '../headless-harnesses';
import { harnessSessions, placeOf } from '../load-test/harness-sessions';

const workspace = '/tmp/ripple-load-test-x';
const folder = '/work/out/run';
const sessions = harnessSessions({
  url: 'http://127.0.0.1:1/mcp',
  tokens: { coordinator: 'c-token', builder: 'b-token' },
  prompts: { coordinator: 'coordinate', builder: 'build' },
  model: 'p/m',
  installRoot: '/h/opencode',
  place: placeOf(workspace, folder),
  parent: { HOME: '/home/op', PATH: '/bin', RIPPLE_TOKEN: 'secret', XDG_DATA_HOME: '/home/op/d' },
});

describe('The load test harness sessions', () => {
  it('start Claude Code as the real run does, saving no session', () => {
    const { command } = sessions.coordinator.plan;

    expect(command).toEqual(
      claudeCodeCommand({
        prompt: 'coordinate',
        mcpConfiguration: join(folder, 'coordinator.mcp.json'),
        allowedTools: ['mcp__ripple', 'Skill'],
      }),
    );
    expect(command).toContain('--no-session-persistence');
  });
  it('start OpenCode as the real run does', () => {
    expect(sessions.builder.plan.command).toEqual(
      openCodeCommand({ binary: '/h/opencode/bin/opencode', model: 'p/m', prompt: 'build' }),
    );
  });
  it('give OpenCode the home and data folder of its isolated install and no Claude Code skills', () => {
    const { environment } = sessions.builder;

    expect(environment.HOME).toBe('/h/opencode/home');
    expect(environment.XDG_DATA_HOME).toBe('/h/opencode/data');
    expect(environment.OPENCODE_DISABLE_CLAUDE_CODE).toBe('1');
    expect(sessions.builder.plan.links).toEqual([]);
  });
  it('keep git inside the workspace and the operator out of the environment', () => {
    for (const { environment } of Object.values(sessions)) {
      expect(environment.GIT_CEILING_DIRECTORIES).toBe(dirname(workspace));
      expect(environment.PWD).toBe(workspace);
      expect(environment.XDG_CONFIG_HOME).toBe(join(folder, 'harness-config'));
      expect(environment.RIPPLE_TOKEN).toBeUndefined();
    }
  });
});
