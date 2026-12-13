import { describe, expect, it } from 'bun:test';
import { claudeCodeWake } from '@/wake/infrastructure/adapters/claude-code/claudeCodeWake';
import { herdrWake } from '@/wake/infrastructure/adapters/herdr/herdrWake';
import { inSessionWake } from '@/wake/infrastructure/adapters/in-session/inSessionWake';
import { openCodeWake } from '@/wake/infrastructure/adapters/opencode/openCodeWake';
import { wakeKinds } from '@/wake/infrastructure/wakeKinds';

describe('The wake kinds', () => {
  it('gives each wake value its own kind', () => {
    expect(wakeKinds).toEqual({
      herdr: herdrWake,
      'claude-code': claudeCodeWake,
      opencode: openCodeWake,
      'in-session': inSessionWake,
    });
  });
});
